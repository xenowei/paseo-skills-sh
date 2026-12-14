import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, normalize, resolve } from "node:path";
import type { PluginHookPayload } from "@getpaseo/plugin/server";
import type {
  AgyAutoPermission,
  AgyBlockedBy,
  AgyDirPermission,
  AgyPermissionMode,
  AgyPermissionsState,
} from "../shared/contracts";
import { displayHomePath, expandPath } from "./path-complete";

type MatchKind = "exact" | "ancestor" | "wildcard";

export type AgyFileAccessOp = "read" | "write";

export interface AgyFileAccessDecision {
  allowed: boolean;
  reason:
    | "allowed"
    | "unconfigured"
    | "insufficient_mode"
    | "blocked"
    | "settings_error"
    | "invalid_path";
  matchedSource?: string;
}

export interface AgySyncSourcesOptions {
  configuredSources: readonly string[];
  autoMode: AgyAutoPermission;
  overrides?: Readonly<Record<string, AgyPermissionMode>>;
  removedSources?: readonly string[];
  enforceDowngrade?: boolean;
}

export interface AgyPermissionsManagerOptions {
  home: string;
  settingsPath?: string;
  platform?: NodeJS.Platform;
}

export interface AgyPermissionsManager {
  readonly settingsPath: string;
  readState(configuredSources: readonly string[]): Promise<AgyPermissionsState>;
  setDirectoryPermission(
    configuredSources: readonly string[],
    source: string,
    mode: AgyPermissionMode,
  ): Promise<AgyPermissionsState>;
  grantAllMissing(
    configuredSources: readonly string[],
    mode: "read" | "write",
  ): Promise<AgyPermissionsState>;
  syncSources(options: AgySyncSourcesOptions): Promise<AgyPermissionsState>;
  checkFileAccess(
    configuredSources: readonly string[],
    filePath: string,
    op: AgyFileAccessOp,
  ): Promise<AgyFileAccessDecision>;
}

interface LoadedSettings {
  exists: boolean;
  root: Record<string, unknown> | null;
  error: string | null;
}

interface ResolvedSource {
  source: string;
  expandedPath: string | null;
  rulePath: string | null;
  exists: boolean;
  candidates: string[];
}

export function defaultAgySettingsPath(home: string): string {
  return join(home, ".gemini", "antigravity-cli", "settings.json");
}

export function normalizeAgyRulePath(absPath: string): string {
  const forward = absPath.replace(/\\/g, "/");
  if (forward === "/") return "/";
  if (/^[A-Za-z]:\/+$/.test(forward)) return `${forward.slice(0, 2)}/`;
  return forward.replace(/\/+$/, "");
}

export function isSafeAgyRulePath(rulePath: string): boolean {
  return rulePath.length > 0 && !/[)\r\n\0]/.test(rulePath);
}

export function formatAgyRule(action: "read_file" | "write_file", rulePath: string): string {
  if (!isSafeAgyRulePath(rulePath)) {
    throw new Error("Path contains characters that cannot be represented in an agy permission rule");
  }
  return `${action}(${rulePath})`;
}

export function parseAgyFileRule(
  rule: string,
): { action: "read_file" | "write_file"; target: string } | null {
  const match = /^(read_file|write_file)\((.+)\)$/.exec(rule);
  if (!match) return null;
  return {
    action: match[1] as "read_file" | "write_file",
    target: match[2],
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeComparePath(rawPath: string, platform: NodeJS.Platform): string {
  let norm = normalizeAgyRulePath(rawPath);
  if (platform === "win32") {
    norm = norm.replace(/^[A-Za-z]:(?=\/)/, "").toLowerCase();
  }
  return norm;
}

function looksAbsoluteRuleTarget(target: string): boolean {
  return /^(?:\/|\\|[A-Za-z]:[\\/])/.test(target);
}

function matchTarget(
  ruleTarget: string,
  candidates: readonly string[],
  platform: NodeJS.Platform,
): MatchKind | null {
  if (ruleTarget === "*") return "wildcard";
  if (!looksAbsoluteRuleTarget(ruleTarget) || candidates.length === 0) return null;

  const normRule = normalizeComparePath(ruleTarget, platform);
  if (!normRule) return null;

  for (const candidate of candidates) {
    if (candidate === normRule) return "exact";
  }

  for (const candidate of candidates) {
    if (normRule === "/" || candidate.startsWith(`${normRule}/`)) {
      return "ancestor";
    }
  }

  return null;
}

async function isDirectory(path: string | null): Promise<boolean> {
  if (!path) return false;
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function deduplicateSources(configuredSources: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of configuredSources) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function readPermissionLists(root: Record<string, unknown> | null): {
  allow: string[];
  ask: string[];
  deny: string[];
} {
  if (!root || !isPlainObject(root.permissions)) {
    return { allow: [], ask: [], deny: [] };
  }
  const perms = root.permissions;
  const pick = (list: unknown) =>
    Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === "string") : [];
  return {
    allow: pick(perms.allow),
    ask: pick(perms.ask),
    deny: pick(perms.deny),
  };
}

function specificityRank(match: MatchKind): number {
  if (match === "exact") return 3;
  if (match === "ancestor") return 2;
  return 1;
}

function findBlockingRule(
  rules: readonly string[],
  candidates: readonly string[],
  platform: NodeJS.Platform,
): string | null {
  let bestRule: string | null = null;
  let bestScore = -1;
  for (const rule of rules) {
    const parsed = parseAgyFileRule(rule);
    if (!parsed) continue;
    const match = matchTarget(parsed.target, candidates, platform);
    if (!match) continue;
    const score = specificityRank(match) * 2 + (parsed.action === "read_file" ? 1 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestRule = rule;
    }
  }
  return bestRule;
}

function evaluateAllow(
  allowRules: readonly string[],
  candidates: readonly string[],
  platform: NodeJS.Platform,
): {
  directMode: AgyPermissionMode;
  effectiveMode: AgyPermissionMode;
  matchedRule: string | null;
} {
  let directWrite: string | null = null;
  let ancestorWrite: string | null = null;
  let wildcardWrite: string | null = null;
  let directRead: string | null = null;
  let ancestorRead: string | null = null;
  let wildcardRead: string | null = null;

  for (const rule of allowRules) {
    const parsed = parseAgyFileRule(rule);
    if (!parsed) continue;
    const match = matchTarget(parsed.target, candidates, platform);
    if (!match) continue;
    if (parsed.action === "write_file") {
      if (match === "exact") directWrite ??= rule;
      else if (match === "ancestor") ancestorWrite ??= rule;
      else wildcardWrite ??= rule;
    } else {
      if (match === "exact") directRead ??= rule;
      else if (match === "ancestor") ancestorRead ??= rule;
      else wildcardRead ??= rule;
    }
  }

  const directMode: AgyPermissionMode = directWrite
    ? "write"
    : directRead
      ? "read"
      : "none";
  const anyWrite = directWrite ?? ancestorWrite ?? wildcardWrite;
  const anyRead = directRead ?? ancestorRead ?? wildcardRead;
  const effectiveMode: AgyPermissionMode = anyWrite ? "write" : anyRead ? "read" : "none";
  const matchedRule = directWrite ?? anyWrite ?? directRead ?? anyRead ?? null;

  return { directMode, effectiveMode, matchedRule };
}

function validateRuleList(value: unknown, fieldName: string): string | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== "string")) {
    return `Invalid permissions.${fieldName} list in settings.json`;
  }
  return null;
}

const READ_TOOL_NAMES = new Set(["read_file", "read", "view_file"]);
const WRITE_TOOL_NAMES = new Set([
  "write_file",
  "edit_file",
  "replace_file_content",
  "multi_replace_file_content",
  "write",
  "edit",
]);
const INPUT_PATH_KEYS = [
  "filePath",
  "file_path",
  "path",
  "Path",
  "TargetFile",
  "AbsolutePath",
] as const;

export function isAntigravityProvider(provider: string): boolean {
  const lower = provider.trim().toLowerCase();
  return lower === "antigravity" || lower.startsWith("antigravity/");
}

function resolveRequestFilePath(raw: unknown, cwd?: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\0")) return null;
  if (isAbsolute(trimmed)) return normalize(trimmed);
  if (!cwd || !cwd.trim() || !isAbsolute(cwd.trim())) return null;
  return resolve(cwd.trim(), trimmed);
}

/**
 * Extracts a file read/write intent and resolved filesystem path from a pending Paseo tool
 * permission request. Fails closed (`null`) on ambiguous inputs or non-file operations.
 */
export function extractFilePermissionRequest(
  request: PluginHookPayload<"agent.permission.before">["request"],
  cwd?: string,
): { op: AgyFileAccessOp; filePath: string } | null {
  if (request.kind !== "tool") return null;

  const detail = request.detail;
  if (detail && detail.type !== "unknown") {
    if (detail.type === "read") {
      const filePath = resolveRequestFilePath(detail.filePath, cwd);
      return filePath ? { op: "read", filePath } : null;
    }
    if (detail.type === "write" || detail.type === "edit") {
      const filePath = resolveRequestFilePath(detail.filePath, cwd);
      return filePath ? { op: "write", filePath } : null;
    }
    return null;
  }

  const toolName = request.name.trim().toLowerCase();
  const op: AgyFileAccessOp | null = READ_TOOL_NAMES.has(toolName)
    ? "read"
    : WRITE_TOOL_NAMES.has(toolName)
      ? "write"
      : null;
  if (!op) return null;

  const rawObj = isPlainObject(request.input)
    ? request.input
    : detail?.type === "unknown" && isPlainObject(detail.input)
      ? detail.input
      : null;
  if (!rawObj) return null;

  const resolvedPaths: string[] = [];
  for (const key of INPUT_PATH_KEYS) {
    const val = rawObj[key];
    if (val === undefined) continue;
    if (typeof val !== "string" || !val.trim()) continue;
    const resolvedPath = resolveRequestFilePath(val, cwd);
    if (!resolvedPath) return null;
    resolvedPaths.push(resolvedPath);
  }
  if (resolvedPaths.length === 0) return null;

  const unique = new Set(resolvedPaths);
  if (unique.size !== 1) return null;
  return { op, filePath: resolvedPaths[0] };
}

function hasParentTraversalSegment(rawPath: string): boolean {
  return rawPath.split(/[\\/]+/).includes("..");
}

function isPathInsideDir(
  candidatePath: string,
  dirPath: string,
  platform: NodeJS.Platform,
): boolean {
  const candidateNorm = normalizeComparePath(candidatePath, platform);
  const dirNorm = normalizeComparePath(dirPath, platform);
  if (!candidateNorm || !dirNorm) return false;
  if (candidateNorm === dirNorm) return true;
  if (dirNorm === "/") return candidateNorm.startsWith("/");
  return candidateNorm.startsWith(`${dirNorm}/`);
}

/**
 * Resolves the canonical filesystem path for `rawPath`, falling back to the nearest existing
 * ancestor directory only when a suffix does not exist yet (e.g. creating a new file). Stops
 * and fails closed if any existing segment fails `realpath` (such as a dangling symlink or loop).
 */
async function resolveCanonicalPath(rawPath: string): Promise<string | null> {
  if (!rawPath || rawPath.includes("\0")) return null;
  const trimmed = rawPath.trim();
  if (!trimmed || !isAbsolute(trimmed) || hasParentTraversalSegment(trimmed)) {
    return null;
  }
  const normalizedPath = normalize(trimmed);

  try {
    return await realpath(normalizedPath);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      return null;
    }
  }

  // If the path itself exists (e.g. a dangling symlink), refuse to walk above it.
  try {
    await lstat(normalizedPath);
    return null;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      return null;
    }
  }

  const missingTail: string[] = [];
  let cursor = normalizedPath;
  while (true) {
    const parent = dirname(cursor);
    if (parent === cursor) return null;
    missingTail.unshift(basename(cursor));
    cursor = parent;

    try {
      const realAncestor = await realpath(cursor);
      const ancestorStat = await stat(realAncestor);
      if (!ancestorStat.isDirectory()) return null;
      return join(realAncestor, ...missingTail);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        return null;
      }
      // If `cursor` itself exists (e.g. dangling symlink) while `realpath` failed, fail closed.
      try {
        await lstat(cursor);
        return null;
      } catch (lstatError) {
        const lstatCode = (lstatError as NodeJS.ErrnoException | undefined)?.code;
        if (lstatCode !== "ENOENT" && lstatCode !== "ENOTDIR") {
          return null;
        }
      }
    }
  }
}

export function createAgyPermissionsManager(
  options: AgyPermissionsManagerOptions,
): AgyPermissionsManager {
  const { home, platform = process.platform } = options;
  const settingsPath = options.settingsPath ?? defaultAgySettingsPath(home);
  const displayPath = displayHomePath(settingsPath, home);
  let queue: Promise<unknown> = Promise.resolve();

  function serial<T>(work: () => Promise<T>): Promise<T> {
    const pending = queue.then(work);
    queue = pending.catch(() => undefined);
    return pending;
  }

  async function loadSettings(): Promise<LoadedSettings> {
    let raw: string;
    try {
      raw = await readFile(settingsPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        return { exists: false, root: {}, error: null };
      }
      return {
        exists: true,
        root: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isPlainObject(parsed)) {
        return {
          exists: true,
          root: null,
          error: "Expected a JSON object at the root of settings.json",
        };
      }
      if (parsed.permissions !== undefined) {
        if (!isPlainObject(parsed.permissions)) {
          return {
            exists: true,
            root: null,
            error: "Expected permissions to be a JSON object in settings.json",
          };
        }
        const listError =
          validateRuleList(parsed.permissions.allow, "allow") ??
          validateRuleList(parsed.permissions.ask, "ask") ??
          validateRuleList(parsed.permissions.deny, "deny");
        if (listError) {
          return { exists: true, root: null, error: listError };
        }
      }
      return { exists: true, root: parsed, error: null };
    } catch (error) {
      return {
        exists: true,
        root: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function writeAtomicJson(root: Record<string, unknown>): Promise<void> {
    await mkdir(dirname(settingsPath), { recursive: true });
    const raw = `${JSON.stringify(root, null, 2)}\n`;
    const temp = `${settingsPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, raw, { mode: 0o600 });
      await rename(temp, settingsPath);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function resolveSource(source: string): Promise<ResolvedSource> {
    const expandedPath = expandPath(source, home);
    const exists = await isDirectory(expandedPath);
    const real = exists && expandedPath ? await realpath(expandedPath).catch(() => null) : null;
    const rawRulePath = real
      ? normalizeAgyRulePath(real)
      : expandedPath
        ? normalizeAgyRulePath(expandedPath)
        : null;
    const rulePath = rawRulePath && isSafeAgyRulePath(rawRulePath) ? rawRulePath : null;

    const candidates = Array.from(
      new Set(
        [expandedPath, real]
          .filter((item): item is string => Boolean(item))
          .map((item) => normalizeComparePath(item, platform)),
      ),
    );

    return { source, expandedPath, rulePath, exists, candidates };
  }

  function evaluateResolved(
    resolved: ResolvedSource,
    lists: { allow: string[]; ask: string[]; deny: string[] },
  ): AgyDirPermission {
    const { directMode, effectiveMode, matchedRule } = evaluateAllow(
      lists.allow,
      resolved.candidates,
      platform,
    );
    const denyRule = findBlockingRule(lists.deny, resolved.candidates, platform);
    const askRule = denyRule ? null : findBlockingRule(lists.ask, resolved.candidates, platform);
    const blockedBy: AgyBlockedBy | null = denyRule
      ? { list: "deny", rule: denyRule }
      : askRule
        ? { list: "ask", rule: askRule }
        : null;

    return {
      source: resolved.source,
      expandedPath: resolved.expandedPath,
      rulePath: resolved.rulePath,
      exists: resolved.exists,
      directMode,
      effectiveMode,
      matchedRule,
      blockedBy,
      readRule: resolved.rulePath ? formatAgyRule("read_file", resolved.rulePath) : null,
      writeRule: resolved.rulePath ? formatAgyRule("write_file", resolved.rulePath) : null,
    };
  }

  async function buildState(
    configuredSources: readonly string[],
    loaded: LoadedSettings,
  ): Promise<AgyPermissionsState> {
    const sources = deduplicateSources(configuredSources);
    const lists = readPermissionLists(loaded.root);
    const resolved = await Promise.all(sources.map(resolveSource));
    return {
      settingsPath: displayPath,
      settingsExists: loaded.exists,
      error: loaded.error,
      directories: resolved.map((item) => evaluateResolved(item, lists)),
    };
  }

  async function findConfiguredSource(
    configuredSources: readonly string[],
    inputSource: string,
  ): Promise<ResolvedSource | null> {
    const trimmed = inputSource.trim();
    if (!trimmed) return null;
    const sources = deduplicateSources(configuredSources);
    const resolvedList = await Promise.all(sources.map(resolveSource));

    const exact = resolvedList.find((item) => item.source === trimmed);
    if (exact) return exact;

    const inputExpanded = expandPath(trimmed, home);
    const inputReal =
      inputExpanded && (await isDirectory(inputExpanded))
        ? await realpath(inputExpanded).catch(() => null)
        : null;
    const inputCandidates = new Set(
      [inputExpanded, inputReal]
        .filter((item): item is string => Boolean(item))
        .map((item) => normalizeComparePath(item, platform)),
    );
    if (inputCandidates.size === 0) return null;

    return (
      resolvedList.find((item) =>
        item.candidates.some((candidate) => inputCandidates.has(candidate)),
      ) ?? null
    );
  }

  function updateAllowForSource(
    allow: string[],
    resolved: ResolvedSource,
    mode: AgyPermissionMode,
  ): string[] {
    if (!resolved.rulePath) {
      throw new Error(
        resolved.expandedPath
          ? "Path contains characters that cannot be represented in an agy permission rule"
          : "E_TARGET_PATH",
      );
    }
    const next = allow.filter((rule) => {
      const parsed = parseAgyFileRule(rule);
      if (!parsed) return true;
      return matchTarget(parsed.target, resolved.candidates, platform) !== "exact";
    });
    if (mode === "read") {
      next.push(formatAgyRule("read_file", resolved.rulePath));
    } else if (mode === "write") {
      next.push(formatAgyRule("write_file", resolved.rulePath));
    }
    return next;
  }

  function applyAllowChanges(
    root: Record<string, unknown>,
    nextAllow: string[],
  ): Record<string, unknown> {
    const nextRoot: Record<string, unknown> = { ...root };
    const existingPerms = isPlainObject(nextRoot.permissions) ? nextRoot.permissions : {};
    const nextPerms: Record<string, unknown> = { ...existingPerms };
    if (nextAllow.length > 0) {
      nextPerms.allow = nextAllow;
    } else {
      delete nextPerms.allow;
    }
    if (Object.keys(nextPerms).length > 0) {
      nextRoot.permissions = nextPerms;
    } else {
      delete nextRoot.permissions;
    }
    return nextRoot;
  }

  return {
    settingsPath,

    readState: (configuredSources) =>
      serial(async () => {
        const loaded = await loadSettings();
        return buildState(configuredSources, loaded);
      }),

    setDirectoryPermission: (configuredSources, source, mode) =>
      serial(async () => {
        const resolved = await findConfiguredSource(configuredSources, source);
        if (!resolved) {
          throw new Error("E_NOT_SOURCE");
        }
        const loaded = await loadSettings();
        if (loaded.error !== null || loaded.root === null) {
          throw new Error(loaded.error ?? "Failed to read settings.json");
        }
        const lists = readPermissionLists(loaded.root);
        const nextAllow = updateAllowForSource(lists.allow, resolved, mode);
        const nextRoot = applyAllowChanges(loaded.root, nextAllow);
        if (loaded.exists || Object.keys(nextRoot).length > 0) {
          await writeAtomicJson(nextRoot);
          return buildState(configuredSources, { exists: true, root: nextRoot, error: null });
        }
        return buildState(configuredSources, loaded);
      }),

    grantAllMissing: (configuredSources, mode) =>
      serial(async () => {
        const loaded = await loadSettings();
        if (loaded.error !== null || loaded.root === null) {
          throw new Error(loaded.error ?? "Failed to read settings.json");
        }
        const sources = deduplicateSources(configuredSources);
        const resolvedList = await Promise.all(sources.map(resolveSource));
        let nextAllow = readPermissionLists(loaded.root).allow;
        let changed = false;

        for (const resolved of resolvedList) {
          if (!resolved.rulePath) continue;
          const { effectiveMode } = evaluateAllow(nextAllow, resolved.candidates, platform);
          const needsUpgrade =
            mode === "read" ? effectiveMode === "none" : effectiveMode !== "write";
          if (!needsUpgrade) continue;
          nextAllow = updateAllowForSource(nextAllow, resolved, mode);
          changed = true;
        }

        if (!changed) {
          return buildState(configuredSources, loaded);
        }
        const nextRoot = applyAllowChanges(loaded.root, nextAllow);
        await writeAtomicJson(nextRoot);
        return buildState(configuredSources, { exists: true, root: nextRoot, error: null });
      }),

    syncSources: ({
      configuredSources,
      autoMode,
      overrides,
      removedSources,
      enforceDowngrade = false,
    }) =>
      serial(async () => {
        const loaded = await loadSettings();
        if (loaded.error !== null || loaded.root === null || autoMode === "off") {
          return buildState(configuredSources, loaded);
        }

        const sources = deduplicateSources(configuredSources);
        const resolvedList = await Promise.all(sources.map(resolveSource));
        let nextAllow = readPermissionLists(loaded.root).allow;
        let changed = false;

        if (removedSources && removedSources.length > 0) {
          const keptCandidates = new Set<string>();
          for (const item of resolvedList) {
            for (const candidate of item.candidates) keptCandidates.add(candidate);
          }
          const removedList = await Promise.all(
            deduplicateSources(removedSources).map(resolveSource),
          );
          const removedCandidates: string[] = [];
          for (const rem of removedList) {
            for (const candidate of rem.candidates) {
              if (!keptCandidates.has(candidate)) {
                removedCandidates.push(candidate);
              }
            }
          }
          if (removedCandidates.length > 0) {
            const filtered = nextAllow.filter((rule) => {
              const parsed = parseAgyFileRule(rule);
              if (!parsed) return true;
              return matchTarget(parsed.target, removedCandidates, platform) !== "exact";
            });
            if (filtered.length !== nextAllow.length) {
              nextAllow = filtered;
              changed = true;
            }
          }
        }

        const overrideByCandidate = new Map<string, AgyPermissionMode>();
        if (overrides) {
          for (const [key, mode] of Object.entries(overrides)) {
            const expanded = expandPath(key.trim(), home);
            if (expanded) {
              overrideByCandidate.set(normalizeComparePath(expanded, platform), mode);
            }
          }
        }

        for (const resolved of resolvedList) {
          if (!resolved.rulePath) continue;
          let override = overrides?.[resolved.source];
          if (override === undefined && overrideByCandidate.size > 0) {
            for (const candidate of resolved.candidates) {
              const candidateMatch = overrideByCandidate.get(candidate);
              if (candidateMatch !== undefined) {
                override = candidateMatch;
                break;
              }
            }
          }

          const { directMode, effectiveMode } = evaluateAllow(
            nextAllow,
            resolved.candidates,
            platform,
          );

          let desired: AgyPermissionMode | null = null;
          if (override !== undefined) {
            if (directMode !== override) {
              desired = override;
            }
          } else if (enforceDowngrade) {
            if (autoMode === "read") {
              if (directMode === "write" || effectiveMode === "none") {
                desired = "read";
              }
            } else if (effectiveMode !== "write") {
              desired = "write";
            }
          } else if (autoMode === "read") {
            if (effectiveMode === "none") {
              desired = "read";
            }
          } else if (effectiveMode !== "write") {
            desired = "write";
          }

          if (desired !== null) {
            nextAllow = updateAllowForSource(nextAllow, resolved, desired);
            changed = true;
          }
        }

        if (!changed) {
          return buildState(configuredSources, loaded);
        }
        const nextRoot = applyAllowChanges(loaded.root, nextAllow);
        if (loaded.exists || Object.keys(nextRoot).length > 0) {
          await writeAtomicJson(nextRoot);
          return buildState(configuredSources, { exists: true, root: nextRoot, error: null });
        }
        return buildState(configuredSources, loaded);
      }),

    checkFileAccess: (configuredSources, filePath, op) =>
      serial(async () => {
        const canonicalFile = await resolveCanonicalPath(filePath);
        if (!canonicalFile) {
          return { allowed: false, reason: "invalid_path" };
        }

        const loaded = await loadSettings();
        if (loaded.error !== null || loaded.root === null) {
          return { allowed: false, reason: "settings_error" };
        }

        const sources = deduplicateSources(configuredSources);
        if (sources.length === 0) {
          return { allowed: false, reason: "unconfigured" };
        }

        const lists = readPermissionLists(loaded.root);
        const resolved = await Promise.all(sources.map(resolveSource));
        const matching: ResolvedSource[] = [];
        for (const item of resolved) {
          const canonicalBase =
            !item.exists && item.expandedPath ? await resolveCanonicalPath(item.expandedPath) : null;
          const dirBase = item.exists
            ? (item.rulePath ?? item.expandedPath)
            : (canonicalBase ?? item.rulePath ?? item.expandedPath);
          if (dirBase && isPathInsideDir(canonicalFile, dirBase, platform)) {
            matching.push(item);
          }
        }

        if (matching.length === 0) {
          return { allowed: false, reason: "unconfigured" };
        }

        const fileCandidates = Array.from(
          new Set(
            [canonicalFile, normalize(filePath.trim())]
              .filter((item) => item && !hasParentTraversalSegment(item) && isSafeAgyRulePath(item))
              .map((item) => normalizeComparePath(item, platform)),
          ),
        );
        const fileBlocked =
          findBlockingRule(lists.deny, fileCandidates, platform) ??
          findBlockingRule(lists.ask, fileCandidates, platform);
        if (fileBlocked) {
          return { allowed: false, reason: "blocked" };
        }

        const evaluated = matching.map((item) => evaluateResolved(item, lists));
        if (evaluated.some((dir) => dir.blockedBy !== null)) {
          return { allowed: false, reason: "blocked" };
        }

        const permitted = evaluated.find((dir) =>
          op === "read"
            ? dir.effectiveMode === "read" || dir.effectiveMode === "write"
            : dir.effectiveMode === "write",
        );
        if (permitted) {
          return { allowed: true, reason: "allowed", matchedSource: permitted.source };
        }

        return { allowed: false, reason: "insufficient_mode" };
      }),
  };
}
