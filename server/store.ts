import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  type AgyPermissionMode,
  type CheckerStatus,
  type ConfigWriteResult,
  DEFAULT_DEPLOY_TARGETS,
  type DeployTarget,
  type InstalledSkill,
  installedSkillSchema,
  type PluginConfig,
  pluginConfigSchema,
  type PluginSnapshot,
} from "../shared/contracts";
import {
  displayHomePath,
  readSkillHubConfig,
  resolveUserConfigRoot,
  type SkillHubConfigSnapshot,
} from "./path-complete";

const APP_DIR = "paseo-skills-sh";
const CONFIG_FILE = "config.json";
const INSTALLED_FILE = "installed.json";
const STORE_VERSION = 1;

const configEnvelopeSchema = z.object({
  version: z.number().int().positive(),
  values: z.unknown(),
});

const installedEnvelopeSchema = z.object({
  version: z.number().int().positive(),
  skills: z.array(installedSkillSchema),
});

export interface PluginStoreOptions {
  dataDir: string;
  home: string;
  readSkillHubSources?: () => Promise<string[]>;
  readSkillHubConfig?: () => Promise<SkillHubConfigSnapshot>;
}

export interface PluginStore {
  readonly dataDir: string;
  readonly configPath: string;
  readonly installedPath: string;
  readonly displayConfigPath: string;
  readSnapshot(): Promise<PluginSnapshot>;
  readConfigState(): Promise<{ config: PluginConfig; revision: string }>;
  writeConfig(revision: string, values: unknown): Promise<ConfigWriteResult>;
  ensureTargetDirRegistered(targetDir: string): Promise<void>;
  setAgyDirOverride(source: string, mode: AgyPermissionMode): Promise<PluginConfig>;
  clearAgyDirOverridesForMode(mode: "read" | "write"): Promise<PluginConfig>;
  readInstalled(): Promise<InstalledSkill[]>;
  upsertInstalled(skill: InstalledSkill): Promise<InstalledSkill[]>;
  patchInstalled(
    updater: (skills: InstalledSkill[]) => InstalledSkill[] | Promise<InstalledSkill[]>,
  ): Promise<InstalledSkill[]>;
  removeInstalled(id: string): Promise<{ removed: InstalledSkill | null; skills: InstalledSkill[] }>;
  reconcileDiskStatus(): Promise<InstalledSkill[]>;
  getCheckerStatus(): CheckerStatus;
  setCheckerStatus(patch: Partial<CheckerStatus>): Promise<void>;
  subscribe(listener: (snapshot: PluginSnapshot) => void): () => void;
}

function revisionOf(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function formatError(error: unknown): string {
  if (error instanceof z.ZodError) return error.issues.map((issue) => issue.message).join("\n");
  return error instanceof Error ? error.message : String(error);
}

async function existsDirWithSkillMd(dir: string): Promise<boolean> {
  try {
    const dirStat = await stat(dir);
    if (!dirStat.isDirectory()) return false;
    const mdStat = await stat(join(dir, "SKILL.md"));
    return mdStat.isFile();
  } catch {
    return false;
  }
}

/**
 * Resolves the persistent data directory outside Paseo's managed plugin-settings directory
 * so configuration and tracked skill metadata survive plugin uninstall and reinstall.
 */
export function defaultDataDir(
  home: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return join(resolveUserConfigRoot(home, platform, env), APP_DIR);
}

const EMPTY_HUB_CONFIG: SkillHubConfigSnapshot = { sources: [], targets: [] };

function seededDeployTargets(hub: SkillHubConfigSnapshot): DeployTarget[] {
  if (hub.targets.length > 0) {
    return hub.targets.map((target) => ({ ...target }));
  }
  return DEFAULT_DEPLOY_TARGETS.map((target) => ({ ...target }));
}

/**
 * Serialized, atomic JSON store for plugin configuration and tracked skills.
 */
export function createPluginStore(options: PluginStoreOptions): PluginStore {
  const { dataDir, home } = options;
  const configPath = join(dataDir, CONFIG_FILE);
  const installedPath = join(dataDir, INSTALLED_FILE);
  const displayConfigPath = displayHomePath(configPath, home);
  const loadHubConfig =
    options.readSkillHubConfig ??
    (options.readSkillHubSources
      ? async (): Promise<SkillHubConfigSnapshot> => ({
          sources: await options.readSkillHubSources!(),
          targets: [],
        })
      : () => readSkillHubConfig(home));

  const listeners = new Set<(snapshot: PluginSnapshot) => void>();
  let queue: Promise<unknown> = Promise.resolve();

  let checker: CheckerStatus = {
    checking: false,
    lastRunAt: null,
    nextRunAt: null,
    lastError: null,
    lastSummary: null,
  };

  function serial<T>(work: () => Promise<T>): Promise<T> {
    const pending = queue.then(work);
    queue = pending.catch(() => undefined);
    return pending;
  }

  async function readRaw(filePath: string): Promise<{ raw: string | null; revision: string }> {
    try {
      const raw = await readFile(filePath, "utf8");
      return { raw, revision: revisionOf(raw) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
        return { raw: null, revision: "missing" };
      }
      throw error;
    }
  }

  async function writeAtomicJson(filePath: string, payload: unknown): Promise<string> {
    await mkdir(dirname(filePath), { recursive: true });
    const raw = `${JSON.stringify(payload, null, 2)}\n`;
    const temp = `${filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, raw, { mode: 0o600 });
      await rename(temp, filePath);
    } finally {
      await rm(temp, { force: true });
    }
    return revisionOf(raw);
  }

  function normalizeConfigValues(rawValues: PluginConfig): PluginConfig {
    const targetDirs: string[] = [];
    const seen = new Set<string>();
    for (const dir of rawValues.targetDirs) {
      const trimmed = dir.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      targetDirs.push(trimmed);
    }
    const defaultTargetDir = rawValues.defaultTargetDir.trim() || targetDirs[0] || "";
    if (defaultTargetDir && !seen.has(defaultTargetDir)) {
      targetDirs.unshift(defaultTargetDir);
    }

    const deployTargets: DeployTarget[] = [];
    const seenTargetPaths = new Set<string>();
    const seenTargetIds = new Set<string>();
    for (const target of rawValues.deployTargets) {
      const id = target.id.trim();
      const targetPath = target.path.trim();
      if (!id || !targetPath) continue;
      const pathKey = targetPath.replace(/[\\/]+$/, "") || targetPath;
      if (seenTargetPaths.has(pathKey) || seenTargetIds.has(id)) continue;
      seenTargetPaths.add(pathKey);
      seenTargetIds.add(id);
      deployTargets.push({
        id,
        name: target.name.trim(),
        path: targetPath,
      });
    }

    const targetDirSet = new Set(targetDirs);
    const agyDirOverrides: Record<string, AgyPermissionMode> = {};
    for (const [key, mode] of Object.entries(rawValues.agyDirOverrides ?? {})) {
      const trimmedKey = key.trim();
      if (!trimmedKey || !targetDirSet.has(trimmedKey)) continue;
      if (rawValues.agyAutoPermission !== "off" && mode === rawValues.agyAutoPermission) continue;
      agyDirOverrides[trimmedKey] = mode;
    }

    return {
      ...rawValues,
      defaultTargetDir,
      targetDirs,
      deployTargets,
      agyDirOverrides,
    };
  }

  async function readConfigInternal(skillHub: SkillHubConfigSnapshot): Promise<{
    config: PluginConfig;
    revision: string;
  }> {
    const stored = await readRaw(configPath);
    if (stored.raw === null) {
      const defaults = pluginConfigSchema.parse({});
      const seeded: PluginConfig = {
        ...defaults,
        ...(skillHub.sources.length > 0
          ? {
              defaultTargetDir: skillHub.sources[0],
              targetDirs: [...skillHub.sources],
            }
          : {}),
        deployTargets: seededDeployTargets(skillHub),
      };
      return { config: normalizeConfigValues(seeded), revision: "missing" };
    }

    const envelope = configEnvelopeSchema.parse(JSON.parse(stored.raw));
    if (envelope.version > STORE_VERSION) {
      throw new Error("Config was saved by a newer plugin version");
    }
    const rawObj =
      envelope.values && typeof envelope.values === "object" && !Array.isArray(envelope.values)
        ? (envelope.values as Record<string, unknown>)
        : {};
    const hasDeployTargets = Object.prototype.hasOwnProperty.call(rawObj, "deployTargets");
    const parsed = pluginConfigSchema.parse(envelope.values ?? {});
    const withMigratedTargets = hasDeployTargets
      ? parsed
      : { ...parsed, deployTargets: seededDeployTargets(skillHub) };
    return {
      config: normalizeConfigValues(withMigratedTargets),
      revision: stored.revision,
    };
  }

  async function readInstalledInternal(): Promise<InstalledSkill[]> {
    const stored = await readRaw(installedPath);
    if (stored.raw === null) return [];
    const parsed = installedEnvelopeSchema.parse(JSON.parse(stored.raw));
    return parsed.skills;
  }

  async function persistInstalledInternal(skills: InstalledSkill[]): Promise<void> {
    await writeAtomicJson(installedPath, { version: STORE_VERSION, skills });
  }

  async function buildSnapshotInternal(): Promise<PluginSnapshot> {
    const skillHub = await loadHubConfig().catch(() => EMPTY_HUB_CONFIG);
    const [{ config, revision }, installed] = await Promise.all([
      readConfigInternal(skillHub),
      readInstalledInternal(),
    ]);
    return {
      config,
      configRevision: revision,
      configPath: displayConfigPath,
      home,
      skillHubSources: skillHub.sources,
      installed,
      checker: structuredClone(checker),
    };
  }

  function notify(snapshot: PluginSnapshot) {
    for (const listener of listeners) {
      try {
        listener(structuredClone(snapshot));
      } catch {
        // One failing subscriber must not break other listeners or mutations.
      }
    }
  }

  async function emitSnapshotInternal() {
    if (listeners.size === 0) return;
    const snapshot = await buildSnapshotInternal();
    notify(snapshot);
  }

  return {
    dataDir,
    configPath,
    installedPath,
    displayConfigPath,

    readSnapshot: () => serial(buildSnapshotInternal),

    readConfigState: () =>
      serial(async () => {
        const skillHub = await loadHubConfig().catch(() => EMPTY_HUB_CONFIG);
        return readConfigInternal(skillHub);
      }),

    writeConfig: (revision, values) =>
      serial(async () => {
        const stored = await readRaw(configPath);
        if (stored.revision !== revision) {
          return {
            status: "conflict",
            error: "Settings changed on another client. Reload before saving again.",
          };
        }
        let parsed: PluginConfig;
        try {
          parsed = normalizeConfigValues(pluginConfigSchema.parse(values));
        } catch (error) {
          return { status: "invalid", error: formatError(error) };
        }
        await writeAtomicJson(configPath, { version: STORE_VERSION, values: parsed });
        const snapshot = await buildSnapshotInternal();
        notify(snapshot);
        return { status: "saved", snapshot };
      }),

    ensureTargetDirRegistered: (targetDir) =>
      serial(async () => {
        const trimmed = targetDir.trim();
        if (!trimmed) return;
        const skillHub = await loadHubConfig().catch(() => EMPTY_HUB_CONFIG);
        const current = await readConfigInternal(skillHub);
        const alreadyHas = current.config.targetDirs.includes(trimmed);
        const hasDefault = Boolean(current.config.defaultTargetDir.trim());
        if (alreadyHas && hasDefault && current.revision !== "missing") return;
        const nextConfig = normalizeConfigValues({
          ...current.config,
          defaultTargetDir: hasDefault ? current.config.defaultTargetDir : trimmed,
          targetDirs: alreadyHas
            ? current.config.targetDirs
            : [...current.config.targetDirs, trimmed],
        });
        await writeAtomicJson(configPath, { version: STORE_VERSION, values: nextConfig });
        await emitSnapshotInternal();
      }),

    setAgyDirOverride: (source, mode) =>
      serial(async () => {
        const skillHub = await loadHubConfig().catch(() => EMPTY_HUB_CONFIG);
        const current = await readConfigInternal(skillHub);
        const trimmed = source.trim();
        const trimmedNoSlash = trimmed.replace(/[\\/]+$/, "") || trimmed;
        const matchedSource =
          current.config.targetDirs.find((dir) => dir === trimmed) ??
          current.config.targetDirs.find(
            (dir) => (dir.replace(/[\\/]+$/, "") || dir) === trimmedNoSlash,
          );
        if (!matchedSource) return current.config;

        const nextOverrides: Record<string, AgyPermissionMode> = {
          ...current.config.agyDirOverrides,
        };
        if (current.config.agyAutoPermission === "off" || mode === current.config.agyAutoPermission) {
          delete nextOverrides[matchedSource];
        } else {
          nextOverrides[matchedSource] = mode;
        }

        const prevEntries = Object.entries(current.config.agyDirOverrides);
        const nextEntries = Object.entries(nextOverrides);
        const sameOverrides =
          prevEntries.length === nextEntries.length &&
          nextEntries.every(([k, v]) => current.config.agyDirOverrides[k] === v);
        if (sameOverrides && current.revision !== "missing") {
          return current.config;
        }

        const nextConfig = normalizeConfigValues({
          ...current.config,
          agyDirOverrides: nextOverrides,
        });
        await writeAtomicJson(configPath, { version: STORE_VERSION, values: nextConfig });
        await emitSnapshotInternal();
        return nextConfig;
      }),

    clearAgyDirOverridesForMode: (mode) =>
      serial(async () => {
        const skillHub = await loadHubConfig().catch(() => EMPTY_HUB_CONFIG);
        const current = await readConfigInternal(skillHub);
        const prev = current.config.agyDirOverrides;
        const nextOverrides: Record<string, AgyPermissionMode> = {};
        let changed = false;

        for (const [key, overrideMode] of Object.entries(prev)) {
          const clearedByGrantAll =
            mode === "read" ? overrideMode === "none" : overrideMode !== "write";
          if (clearedByGrantAll) {
            changed = true;
          } else {
            nextOverrides[key] = overrideMode;
          }
        }

        if (!changed) return current.config;
        const nextConfig = normalizeConfigValues({
          ...current.config,
          agyDirOverrides: nextOverrides,
        });
        await writeAtomicJson(configPath, { version: STORE_VERSION, values: nextConfig });
        await emitSnapshotInternal();
        return nextConfig;
      }),

    readInstalled: () => serial(readInstalledInternal),

    upsertInstalled: (skill) =>
      serial(async () => {
        const skills = await readInstalledInternal();
        const next = [...skills];
        const idx = next.findIndex(
          (item) => item.id === skill.id || item.localDir === skill.localDir,
        );
        if (idx >= 0) {
          next[idx] = skill;
        } else {
          next.unshift(skill);
        }
        await persistInstalledInternal(next);
        await emitSnapshotInternal();
        return next;
      }),

    patchInstalled: (updater) =>
      serial(async () => {
        const skills = await readInstalledInternal();
        const next = await updater(skills);
        await persistInstalledInternal(next);
        await emitSnapshotInternal();
        return next;
      }),

    removeInstalled: (id) =>
      serial(async () => {
        const skills = await readInstalledInternal();
        const removed = skills.find((item) => item.id === id) ?? null;
        if (!removed) return { removed: null, skills };
        const next = skills.filter((item) => item.id !== id);
        await persistInstalledInternal(next);
        await emitSnapshotInternal();
        return { removed, skills: next };
      }),

    reconcileDiskStatus: () =>
      serial(async () => {
        const skills = await readInstalledInternal();
        let changed = false;
        const next = await Promise.all(
          skills.map(async (skill) => {
            const exists = await existsDirWithSkillMd(skill.localDir);
            if (!exists && skill.updateStatus !== "missing_local") {
              changed = true;
              return {
                ...skill,
                updateStatus: "missing_local" as const,
              };
            }
            if (exists && skill.updateStatus === "missing_local") {
              changed = true;
              return {
                ...skill,
                updateStatus: skill.availableCommitSha
                  ? ("update_available" as const)
                  : ("up_to_date" as const),
              };
            }
            return skill;
          }),
        );
        if (changed) {
          await persistInstalledInternal(next);
          await emitSnapshotInternal();
        }
        return next;
      }),

    getCheckerStatus: () => structuredClone(checker),

    setCheckerStatus: (patch) =>
      serial(async () => {
        checker = { ...checker, ...patch };
        await emitSnapshotInternal();
      }),

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
