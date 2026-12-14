import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Dirent } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import {
  type GithubSkillTarget,
  isSafeDirName,
  isValidGithubSource,
  sanitizeDirName,
} from "../shared/contracts";
import { expandPath } from "./path-complete";
import { resolveGithubSkillTarget, type ResolveGithubTargetDeps } from "./github-url";

const execFileAsync = promisify(execFile);

const DEFAULT_GIT_TIMEOUT_MS = 45_000;
const RAW_TIMEOUT_MS = 8_000;
const MAX_SKILL_BYTES = 256 * 1024;
const RAW_CONCURRENCY = 8;

export interface GitSkillEnv {
  repoUrlForSource?: (source: string) => string;
  fetchRawFile?: (source: string, commitSha: string, filePath: string) => Promise<string | null>;
  gitTimeoutMs?: number;
}

export interface FrontmatterMeta {
  name: string;
  description: string;
}

export interface RemoteSkillPreview {
  source: string;
  skillId: string;
  name: string;
  description: string;
  branch: string;
  subpath: string;
  commitSha: string;
  treeSha: string;
  dirName: string;
  body: string;
  truncated: boolean;
  repoUrl: string;
  skillsShUrl: string;
}

export interface DownloadedSkillPayload {
  source: string;
  skillId: string;
  name: string;
  description: string;
  branch: string;
  subpath: string;
  commitSha: string;
  treeSha: string;
  targetRoot: string;
  dirName: string;
  localDir: string;
}

export type DownloadSkillOutcome =
  | { status: "downloaded"; payload: DownloadedSkillPayload }
  | { status: "exists"; targetDir: string; dirName: string; localDir: string };

function normalizeLoose(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Extracts `name` and `description` from leading YAML frontmatter (`--- ... ---`),
 * supporting quoted scalars and multi-line block scalars (`>`, `>-`, `|`, `|-`).
 */
export function parseFrontmatter(markdown: string): FrontmatterMeta {
  const cleaned = markdown.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n/);
  if (lines.length === 0 || lines[0].trim() !== "---") {
    return { name: "", description: "" };
  }

  let endIndex = -1;
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "---" || trimmed === "...") {
      endIndex = i;
      break;
    }
  }
  if (endIndex < 0) return { name: "", description: "" };

  const fmLines = lines.slice(1, endIndex);
  let name = "";
  let description = "";

  for (let i = 0; i < fmLines.length; i++) {
    const line = fmLines[i];
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    const rawVal = match[2].trim();

    if (key !== "name" && key !== "description") continue;

    if (/^[>|][+-]?$/.test(rawVal)) {
      const folded = rawVal.startsWith(">");
      const blockLines: string[] = [];
      let j = i + 1;
      while (j < fmLines.length) {
        const nextLine = fmLines[j];
        if (nextLine.trim() === "") {
          blockLines.push("");
          j++;
          continue;
        }
        if (!/^\s+/.test(nextLine)) break;
        blockLines.push(nextLine.trim());
        j++;
      }
      i = j - 1;
      const joined = folded
        ? blockLines
            .join(" ")
            .replace(/\s+/g, " ")
            .trim()
        : blockLines.join("\n").trim();
      if (key === "name") name = joined;
      else description = joined;
    } else if (rawVal === "") {
      const contLines: string[] = [];
      let j = i + 1;
      while (j < fmLines.length) {
        const nextLine = fmLines[j];
        if (nextLine.trim() === "") {
          let k = j + 1;
          while (k < fmLines.length && fmLines[k].trim() === "") k++;
          if (k >= fmLines.length || !/^[ \t]+\S/.test(fmLines[k])) break;
          contLines.push("");
          j++;
          continue;
        }
        if (!/^[ \t]+\S/.test(nextLine)) break;
        contLines.push(nextLine.trim());
        j++;
      }
      i = j - 1;
      const joined = contLines.join(" ").replace(/\s+/g, " ").trim();
      if (key === "name") name = joined;
      else description = joined;
    } else {
      const isQuoted =
        (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
        (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2);
      let val: string;
      if (isQuoted) {
        val = unquoteYaml(rawVal);
      } else {
        const parts = [rawVal];
        let j = i + 1;
        while (j < fmLines.length && /^[ \t]+\S/.test(fmLines[j])) {
          parts.push(fmLines[j].trim());
          j++;
        }
        i = j - 1;
        val = parts.join(" ");
      }
      if (key === "name") name = val;
      else description = val;
    }
  }

  return { name, description };
}

function defaultRepoUrl(source: string): string {
  if (!isValidGithubSource(source)) {
    throw new Error(`Invalid GitHub repository source: ${source}`);
  }
  return `https://github.com/${source.trim()}.git`;
}

function resolveRepoUrl(source: string, env?: GitSkillEnv): string {
  if (!isValidGithubSource(source)) {
    throw new Error(`Invalid GitHub repository source: ${source}`);
  }
  return env?.repoUrlForSource ? env.repoUrlForSource(source) : defaultRepoUrl(source);
}

async function defaultFetchRawFile(
  source: string,
  commitSha: string,
  filePath: string,
): Promise<string | null> {
  if (!isValidGithubSource(source)) return null;
  const encodedPath = filePath
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const url = `https://raw.githubusercontent.com/${source}/${encodeURIComponent(commitSha)}/${encodedPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RAW_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "paseo-skills-sh-plugin" },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_SKILL_BYTES) {
      return Buffer.from(buf.slice(0, MAX_SKILL_BYTES + 1)).toString("utf8");
    }
    return Buffer.from(buf).toString("utf8");
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function runGit(
  args: string[],
  options?: { cwd?: string; timeoutMs?: number },
): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd: options?.cwd,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "echo",
    },
    timeout: options?.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout;
}

/**
 * Resolves the remote branch and HEAD commit SHA using `git ls-remote` (no GitHub REST API).
 */
export async function lsRemoteHead(
  source: string,
  branch?: string,
  env?: GitSkillEnv,
): Promise<{ branch: string; commitSha: string }> {
  const repoUrl = resolveRepoUrl(source, env);
  const timeoutMs = env?.gitTimeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;

  if (branch && branch.trim()) {
    const targetBranch = branch.trim();
    const refName = `refs/heads/${targetBranch}`;
    const out = await runGit(["ls-remote", repoUrl, refName], { timeoutMs });
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [sha, ref] = trimmed.split(/\s+/);
      if (sha && ref === refName) {
        return { branch: targetBranch, commitSha: sha };
      }
    }
    throw new Error(`Branch ${targetBranch} not found in ${source}`);
  }

  const out = await runGit(["ls-remote", "--symref", repoUrl, "HEAD"], { timeoutMs });
  let resolvedBranch = "";
  let commitSha = "";

  for (const line of out.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const symMatch = /^ref:\s+refs\/heads\/(.+?)\s+HEAD$/.exec(trimmed);
    if (symMatch) {
      resolvedBranch = symMatch[1];
      continue;
    }
    const shaMatch = /^([0-9a-f]{40,})\s+HEAD$/i.exec(trimmed);
    if (shaMatch) {
      commitSha = shaMatch[1];
    }
  }

  if (!commitSha) {
    throw new Error(`Unable to resolve HEAD commit for ${source}`);
  }

  if (!resolvedBranch) {
    const headsOut = await runGit(["ls-remote", "--heads", repoUrl], { timeoutMs });
    const candidates: string[] = [];
    for (const line of headsOut.split(/\r?\n/)) {
      const m = /^([0-9a-f]{40,})\s+refs\/heads\/(.+)$/i.exec(line.trim());
      if (m && m[1] === commitSha) {
        candidates.push(m[2]);
      }
    }
    resolvedBranch =
      candidates.find((c) => c === "main") ??
      candidates.find((c) => c === "master") ??
      candidates[0] ??
      "main";
  }

  return { branch: resolvedBranch, commitSha };
}

/**
 * Clones a repository with `--depth=1 --filter=blob:none --no-checkout` into `destDir`.
 */
export async function cloneBloblessNoCheckout(
  source: string,
  branch: string | undefined,
  destDir: string,
  env?: GitSkillEnv,
): Promise<void> {
  const repoUrl = resolveRepoUrl(source, env);
  const args = ["clone", "--depth=1", "--filter=blob:none", "--no-checkout"];
  if (branch && branch.trim()) {
    args.push("--branch", branch.trim());
  }
  args.push(repoUrl, destDir);
  await runGit(args, { timeoutMs: env?.gitTimeoutMs ?? DEFAULT_GIT_TIMEOUT_MS });
}

/**
 * Lists all `SKILL.md` file paths inside a cloned repository's HEAD tree.
 */
export async function listSkillMdPaths(repoDir: string, timeoutMs?: number): Promise<string[]> {
  const out = await runGit(["-C", repoDir, "ls-tree", "-r", "-z", "--name-only", "HEAD"], {
    timeoutMs,
  });
  return out
    .split("\0")
    .filter((entry) => {
      if (!entry) return false;
      if (entry !== "SKILL.md" && !entry.endsWith("/SKILL.md")) return false;
      const segments = entry.split("/");
      if (segments.includes("node_modules") || segments.includes(".git")) return false;
      return true;
    });
}

/**
 * Returns the Git tree SHA for a skill's `subpath` (`"."` resolves `HEAD^{tree}`), or `null` if absent.
 */
export async function treeShaForSubpath(
  repoDir: string,
  subpath: string,
  timeoutMs?: number,
): Promise<string | null> {
  if (subpath === ".") {
    try {
      const sha = await runGit(["-C", repoDir, "rev-parse", "HEAD^{tree}"], { timeoutMs });
      return sha.trim() || null;
    } catch {
      return null;
    }
  }
  try {
    const out = await runGit(["-C", repoDir, "--literal-pathspecs", "ls-tree", "HEAD", "--", subpath], { timeoutMs });
    for (const line of out.split(/\r?\n/)) {
      const m = /^[0-9]+\s+tree\s+([0-9a-f]{40,})\t/.exec(line.trim());
      if (m) return m[1];
    }
    return null;
  } catch {
    return null;
  }
}

function subpathFromSkillMdPath(skillMdPath: string): string {
  if (skillMdPath === "SKILL.md") return ".";
  return skillMdPath.slice(0, -"/SKILL.md".length);
}

function scoreCandidate(
  subpath: string,
  dirName: string,
  fmName: string,
  skillId: string,
  skillName: string | undefined,
  totalCandidates: number,
): number {
  const targets = [skillId, skillName].filter((v): v is string => Boolean(v && v.trim()));
  const looseTargets = new Set(targets.map(normalizeLoose).filter(Boolean));
  const suffixTargets = new Set(
    targets
      .map((t) => {
        const idx = t.lastIndexOf(":");
        return idx >= 0 ? normalizeLoose(t.slice(idx + 1)) : normalizeLoose(t);
      })
      .filter(Boolean),
  );

  let tier = 0;
  const trimmedFm = fmName.trim();
  const fmLower = trimmedFm.toLowerCase();
  const fmLoose = normalizeLoose(trimmedFm);
  const fmSuffixLoose = trimmedFm.includes(":")
    ? normalizeLoose(trimmedFm.slice(trimmedFm.lastIndexOf(":") + 1))
    : fmLoose;

  if (trimmedFm && targets.some((t) => t === trimmedFm)) {
    tier = 1000;
  } else if (trimmedFm && targets.some((t) => t.toLowerCase() === fmLower)) {
    tier = 900;
  } else if (
    (fmLoose && looseTargets.has(fmLoose)) ||
    (fmSuffixLoose && suffixTargets.has(fmSuffixLoose))
  ) {
    tier = 800;
  } else if (targets.some((t) => t === dirName)) {
    tier = 700;
  } else {
    const dirLoose = normalizeLoose(dirName);
    if (
      dirLoose &&
      (looseTargets.has(dirLoose) || suffixTargets.has(dirLoose))
    ) {
      tier = 600;
    } else if (totalCandidates === 1) {
      tier = 100;
    }
  }

  if (tier === 0) return 0;

  let bonus = 0;
  if (
    subpath.startsWith("skills/") ||
    subpath.startsWith(".agents/skills/") ||
    subpath.startsWith(".claude/skills/")
  ) {
    bonus += 20;
  }
  const depth = subpath === "." ? 0 : subpath.split("/").length;
  bonus -= depth * 2;
  return tier + bonus;
}

async function readSkillMdText(
  repoDir: string,
  source: string,
  commitSha: string,
  filePath: string,
  env?: GitSkillEnv,
): Promise<string | null> {
  const fetcher = env?.fetchRawFile ?? defaultFetchRawFile;
  const fromRaw = await fetcher(source, commitSha, filePath);
  if (fromRaw !== null) return fromRaw;
  try {
    return await runGit(["-C", repoDir, "show", `HEAD:${filePath}`], {
      timeoutMs: env?.gitTimeoutMs,
    });
  } catch {
    return null;
  }
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export interface ResolvedSkillInRepo {
  subpath: string;
  dirName: string;
  treeSha: string;
  frontmatterName: string;
  description: string;
  body: string;
  truncated: boolean;
}

function capMarkdown(raw: string): { body: string; truncated: boolean } {
  if (Buffer.byteLength(raw, "utf8") <= MAX_SKILL_BYTES) {
    return { body: raw, truncated: false };
  }
  const sliced = Buffer.from(raw, "utf8").subarray(0, MAX_SKILL_BYTES).toString("utf8");
  return { body: sliced, truncated: true };
}

/**
 * Resolves the exact subpath, directory name, tree SHA, and SKILL.md content of a skill inside
 * a blobless clone of `source`.
 */
export async function resolveSkillInClone(
  repoDir: string,
  source: string,
  commitSha: string,
  skillId: string,
  skillName?: string,
  env?: GitSkillEnv,
): Promise<ResolvedSkillInRepo> {
  const skillPaths = await listSkillMdPaths(repoDir, env?.gitTimeoutMs);
  if (skillPaths.length === 0) {
    throw new Error(
      `Repository ${source} has no SKILL.md on its default branch, so "${skillId}" cannot be fetched from it. ` +
        `The upstream may have moved its skills to another repository. Search skills.sh for "${skillId}" and pick another source.`,
    );
  }

  const targetLooses = [skillId, skillName]
    .filter((v): v is string => Boolean(v && v.trim()))
    .map(normalizeLoose)
    .filter(Boolean);

  // Inspect likely path-matching candidates first to avoid excessive reads on large monorepos.
  const priority: string[] = [];
  const rest: string[] = [];
  for (const path of skillPaths) {
    const sub = subpathFromSkillMdPath(path);
    const dir = sub === "." ? "" : basename(sub);
    const dirLoose = normalizeLoose(dir);
    if (
      skillPaths.length <= 12 ||
      sub === "." ||
      targetLooses.some((t) => dirLoose === t || (dirLoose && t.includes(dirLoose)))
    ) {
      priority.push(path);
    } else {
      rest.push(path);
    }
  }

  interface ScoredCandidate {
    path: string;
    subpath: string;
    dirName: string;
    fm: FrontmatterMeta;
    rawBody: string;
    score: number;
  }

  async function inspectBatch(paths: string[]): Promise<ScoredCandidate[]> {
    const items = await mapConcurrent(paths, RAW_CONCURRENCY, async (path) => {
      const rawBody = await readSkillMdText(repoDir, source, commitSha, path, env);
      if (rawBody === null) return null;
      const subpath = subpathFromSkillMdPath(path);
      const repoLeaf = source.split("/")[1] || skillId;
      const dirName =
        subpath === "." ? sanitizeDirName(skillId || skillName || repoLeaf) : basename(subpath);
      const fm = parseFrontmatter(rawBody);
      const score = scoreCandidate(
        subpath,
        dirName,
        fm.name,
        skillId,
        skillName,
        skillPaths.length,
      );
      return { path, subpath, dirName, fm, rawBody, score };
    });
    return items.filter((item): item is ScoredCandidate => item !== null);
  }

  let candidates = await inspectBatch(priority);
  let best = candidates
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score || a.subpath.localeCompare(b.subpath))[0];

  if ((!best || best.score < 600) && rest.length > 0) {
    const extra = await inspectBatch(rest);
    candidates = candidates.concat(extra);
    best = candidates
      .filter((c) => c.score > 0)
      .sort((a, b) => b.score - a.score || a.subpath.localeCompare(b.subpath))[0];
  }

  if (!best) {
    const known = [...new Set(candidates.map((c) => c.dirName).filter(Boolean))].sort();
    const shown = known.slice(0, 12);
    const list = shown.length
      ? ` Available skills: ${shown.join(", ")}${known.length > shown.length ? ", …" : ""}.`
      : "";
    throw new Error(`Could not locate skill "${skillId}" in ${source}.${list}`);
  }

  const treeSha = await treeShaForSubpath(repoDir, best.subpath, env?.gitTimeoutMs);
  if (!treeSha) {
    throw new Error(`Failed to resolve Git tree SHA for ${best.subpath} in ${source}`);
  }

  const capped = capMarkdown(best.rawBody);
  return {
    subpath: best.subpath,
    dirName: best.dirName,
    treeSha,
    frontmatterName: best.fm.name || skillName || skillId,
    description: best.fm.description,
    body: capped.body,
    truncated: capped.truncated,
  };
}

function buildSpeculativePaths(skillId: string, skillName?: string): string[] {
  const names = new Set<string>();
  const add = (raw?: string) => {
    const v = raw?.trim();
    if (!v) return;
    names.add(v);
    if (v.includes(":")) {
      const tail = v.split(":").pop()?.trim();
      if (tail) names.add(tail);
      names.add(v.replace(/[:]+/g, "-"));
    }
  };
  add(skillId);
  add(skillName);

  const paths: string[] = [];
  const seen = new Set<string>();
  const push = (p: string) => {
    if (!seen.has(p)) {
      seen.add(p);
      paths.push(p);
    }
  };

  for (const candidate of names) {
    push(`skills/${candidate}/SKILL.md`);
    push(`.agents/skills/${candidate}/SKILL.md`);
    push(`.claude/skills/${candidate}/SKILL.md`);
    push(`${candidate}/SKILL.md`);
  }
  push("SKILL.md");
  return paths;
}

/**
 * Resolves a catalog-reported subpath without guessing by name. Falls back to name matching at
 * the call site when the folder has no SKILL.md (e.g. the catalog points at a nested dir).
 */
async function resolveKnownSubpath(
  repoDir: string,
  source: string,
  skillId: string,
  subpath: string,
  env?: GitSkillEnv,
): Promise<ResolvedSkillInRepo> {
  const commitSha = (await runGit(["-C", repoDir, "rev-parse", "HEAD"], {
    timeoutMs: env?.gitTimeoutMs,
  })).trim();
  const markdown = await readSkillMdText(repoDir, source, commitSha, `${subpath}/SKILL.md`, env);
  if (markdown === null) {
    throw new Error(`No SKILL.md at ${subpath} in ${source}`);
  }
  const treeSha = await treeShaForSubpath(repoDir, subpath, env?.gitTimeoutMs);
  if (!treeSha) {
    throw new Error(`Failed to resolve Git tree SHA for ${subpath} in ${source}`);
  }
  const fm = parseFrontmatter(markdown);
  const capped = capMarkdown(markdown);
  return {
    subpath,
    dirName: basename(subpath),
    treeSha,
    frontmatterName: fm.name || skillId,
    description: fm.description,
    body: capped.body,
    truncated: capped.truncated,
  };
}

/**
 * Fetches remote skill metadata and SKILL.md preview, using fast parallel raw probes when possible
 * and falling back to a blobless shallow clone.
 */
export async function previewRemoteSkill(
  input: { source: string; skillId: string; name?: string; branch?: string },
  env?: GitSkillEnv,
): Promise<RemoteSkillPreview> {
  const { source, skillId, name } = input;
  const head = await lsRemoteHead(source, input.branch, env);
  const fetcher = env?.fetchRawFile ?? defaultFetchRawFile;

  // Fast speculative probe only when raw endpoint is likely available (standard github URL or custom fetcher).
  if (!env?.repoUrlForSource || env?.fetchRawFile) {
    const probes = buildSpeculativePaths(skillId, name);
    const probed = await mapConcurrent(probes, RAW_CONCURRENCY, async (path) => {
      const content = await fetcher(source, head.commitSha, path);
      if (content === null) return null;
      const subpath = subpathFromSkillMdPath(path);
      const repoLeaf = source.split("/")[1] || skillId;
      const dirName =
        subpath === "." ? sanitizeDirName(skillId || name || repoLeaf) : basename(subpath);
      const fm = parseFrontmatter(content);
      const score = scoreCandidate(subpath, dirName, fm.name, skillId, name, 2);
      return { path, subpath, dirName, fm, content, score };
    });

    const hit = probed
      .filter((item): item is NonNullable<typeof item> => item !== null && item.score >= 600)
      .sort((a, b) => b.score - a.score || a.subpath.localeCompare(b.subpath))[0];

    if (hit) {
      const capped = capMarkdown(hit.content);
      return {
        source,
        skillId,
        name: hit.fm.name || name || skillId,
        description: hit.fm.description,
        branch: head.branch,
        subpath: hit.subpath,
        commitSha: head.commitSha,
        treeSha: "",
        dirName: hit.dirName,
        body: capped.body,
        truncated: capped.truncated,
        repoUrl: `https://github.com/${source}`,
        skillsShUrl: `https://skills.sh/${source}/${skillId}`,
      };
    }
  }

  const tmpDir = await mkdtempSafe("skills-sh-preview-");
  try {
    await cloneBloblessNoCheckout(source, head.branch, tmpDir, env);
    const resolved = await resolveSkillInClone(
      tmpDir,
      source,
      head.commitSha,
      skillId,
      name,
      env,
    );
    return {
      source,
      skillId,
      name: resolved.frontmatterName || name || skillId,
      description: resolved.description,
      branch: head.branch,
      subpath: resolved.subpath,
      commitSha: head.commitSha,
      treeSha: resolved.treeSha,
      dirName: resolved.dirName,
      body: resolved.body,
      truncated: resolved.truncated,
      repoUrl: `https://github.com/${source}`,
      skillsShUrl: `https://skills.sh/${source}/${skillId}`,
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}

async function mkdtempSafe(prefix: string): Promise<string> {
  const { mkdtemp } = await import("node:fs/promises");
  return mkdtemp(join(tmpdir(), prefix));
}

/**
 * Checks out a single subpath (or `.` for repository root) inside a `--no-checkout` clone.
 */
export async function checkoutSubpath(
  repoDir: string,
  subpath: string,
  timeoutMs?: number,
): Promise<void> {
  await runGit(["-C", repoDir, "checkout", "HEAD", "--", subpath], { timeoutMs });
}

function within(candidate: string, root: string): boolean {
  const normalizedRoot = resolve(root);
  const normalizedCandidate = resolve(candidate);
  if (normalizedCandidate === normalizedRoot) return true;
  const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep;
  return normalizedCandidate.startsWith(prefix);
}

async function copyTreeClean(
  srcRootReal: string,
  srcCurrent: string,
  destCurrent: string,
): Promise<void> {
  await mkdir(destCurrent, { recursive: true });
  const entries: Dirent[] = await readdir(srcCurrent, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name === ".git") continue;
    const srcEntry = join(srcCurrent, entry.name);
    const destEntry = join(destCurrent, entry.name);

    if (entry.isSymbolicLink()) {
      let targetReal: string;
      try {
        targetReal = await realpath(srcEntry);
      } catch {
        // Skip broken symlinks.
        continue;
      }
      if (!within(targetReal, srcRootReal)) {
        // Reject symlinks escaping outside the skill directory.
        continue;
      }
      const linkTarget = await readlink(srcEntry);
      if (isAbsolute(linkTarget)) {
        const rel = relative(dirname(srcEntry), targetReal);
        await symlink(rel, destEntry);
      } else {
        await symlink(linkTarget, destEntry);
      }
      continue;
    }

    if (entry.isDirectory()) {
      await copyTreeClean(srcRootReal, srcEntry, destEntry);
    } else if (entry.isFile()) {
      await copyFile(srcEntry, destEntry);
    }
  }
}

export type AtomicCopyResult =
  | { status: "copied"; localDir: string }
  | { status: "exists"; localDir: string };

/**
 * Copies a checked-out skill directory into `<targetRoot>/<dirName>` without `.git` metadata,
 * staging on the same filesystem and atomically swapping so existing Skill Hub symlinks stay valid.
 */
export async function copyCleanSubpathAtomic(
  srcDir: string,
  targetRootExpanded: string,
  dirName: string,
  options: { overwrite: boolean },
): Promise<AtomicCopyResult> {
  if (!isSafeDirName(dirName)) {
    throw new Error(`Invalid skill directory name: "${dirName}"`);
  }

  await mkdir(targetRootExpanded, { recursive: true });
  const finalDir = join(targetRootExpanded, dirName);

  let existingStat = null;
  try {
    existingStat = await lstat(finalDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") throw error;
  }

  if (existingStat && !options.overwrite) {
    return { status: "exists", localDir: finalDir };
  }

  const stagingDir = join(targetRootExpanded, `.skills-sh-staging-${randomUUID()}`);
  const backupDir = join(targetRootExpanded, `.skills-sh-backup-${randomUUID()}`);
  let movedToBackup = false;

  try {
    const srcRootReal = await realpath(srcDir);
    await copyTreeClean(srcRootReal, srcDir, stagingDir);
    const skillMdStat = await stat(join(stagingDir, "SKILL.md")).catch(() => null);
    if (!skillMdStat || !skillMdStat.isFile()) {
      throw new Error(`Downloaded directory "${dirName}" does not contain a valid SKILL.md`);
    }

    if (existingStat) {
      await rename(finalDir, backupDir);
      movedToBackup = true;
    }

    try {
      await rename(stagingDir, finalDir);
    } catch (error) {
      if (movedToBackup) {
        await rename(backupDir, finalDir).catch(() => undefined);
      }
      throw error;
    }

    return { status: "copied", localDir: finalDir };
  } finally {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    await rm(backupDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Downloads a selected skill from GitHub into a target directory and returns all recorded Git metadata.
 */
export async function downloadSkill(
  input: {
    source: string;
    skillId: string;
    name?: string;
    /** Exact folder from a catalog result; skips name-based discovery when it has SKILL.md. */
    subpath?: string;
    targetDir: string;
    dirName?: string;
    overwrite: boolean;
  },
  home: string,
  env?: GitSkillEnv,
): Promise<DownloadSkillOutcome> {
  if (!isValidGithubSource(input.source)) {
    throw new Error(`Invalid repository source: "${input.source}"`);
  }
  const targetRootExpanded = expandPath(input.targetDir, home);
  if (!targetRootExpanded) {
    throw new Error(`Target directory must be an absolute path or start with "~/": "${input.targetDir}"`);
  }

  if (input.dirName !== undefined && input.dirName.trim() !== "") {
    if (!isSafeDirName(input.dirName)) {
      throw new Error(`Invalid folder name: "${input.dirName}"`);
    }
  }

  const head = await lsRemoteHead(input.source, undefined, env);
  const tmpDir = await mkdtempSafe("skills-sh-dl-");

  try {
    await cloneBloblessNoCheckout(input.source, head.branch, tmpDir, env);
    const pinnedSubpath = input.subpath?.replace(/^\/+|\/+$/g, "");
    const resolved =
      pinnedSubpath && pinnedSubpath !== "."
        ? await resolveKnownSubpath(tmpDir, input.source, input.skillId, pinnedSubpath, env)
            .catch(() =>
              resolveSkillInClone(
                tmpDir,
                input.source,
                head.commitSha,
                input.skillId,
                input.name,
                env,
              ),
            )
        : await resolveSkillInClone(
            tmpDir,
            input.source,
            head.commitSha,
            input.skillId,
            input.name,
            env,
          );

    const chosenDirName =
      input.dirName && input.dirName.trim() ? input.dirName.trim() : resolved.dirName;
    if (!isSafeDirName(chosenDirName)) {
      throw new Error(`Invalid folder name: "${chosenDirName}"`);
    }

    const candidateLocalDir = join(targetRootExpanded, chosenDirName);
    if (!input.overwrite) {
      const exists = await lstat(candidateLocalDir)
        .then(() => true)
        .catch(() => false);
      if (exists) {
        return {
          status: "exists",
          targetDir: input.targetDir.trim(),
          dirName: chosenDirName,
          localDir: candidateLocalDir,
        };
      }
    }

    await checkoutSubpath(tmpDir, resolved.subpath, env?.gitTimeoutMs);
    const srcSubDir = resolved.subpath === "." ? tmpDir : join(tmpDir, resolved.subpath);
    const copyRes = await copyCleanSubpathAtomic(srcSubDir, targetRootExpanded, chosenDirName, {
      overwrite: input.overwrite,
    });
    if (copyRes.status === "exists") {
      return {
        status: "exists",
        targetDir: input.targetDir.trim(),
        dirName: chosenDirName,
        localDir: copyRes.localDir,
      };
    }

    return {
      status: "downloaded",
      payload: {
        source: input.source,
        skillId: input.skillId,
        name: resolved.frontmatterName || input.name || input.skillId,
        description: resolved.description,
        branch: head.branch,
        subpath: resolved.subpath,
        commitSha: head.commitSha,
        treeSha: resolved.treeSha,
        targetRoot: input.targetDir.trim(),
        dirName: chosenDirName,
        localDir: copyRes.localDir,
      },
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Checks out a skill's subpath from an already-cloned repository and atomically updates `localDir`.
 */
export async function updateSkillFromClone(
  repoDir: string,
  skill: {
    subpath: string;
    targetRoot: string;
    dirName: string;
    localDir: string;
    name: string;
    description: string;
  },
  home: string,
  timeoutMs?: number,
): Promise<{ name: string; description: string; localDir: string }> {
  const targetRootExpanded =
    expandPath(skill.targetRoot, home) ?? dirname(resolve(skill.localDir));
  const dirName = isSafeDirName(skill.dirName) ? skill.dirName : basename(skill.localDir);

  await checkoutSubpath(repoDir, skill.subpath, timeoutMs);
  const srcSubDir = skill.subpath === "." ? repoDir : join(repoDir, skill.subpath);
  const res = await copyCleanSubpathAtomic(srcSubDir, targetRootExpanded, dirName, {
    overwrite: true,
  });
  if (res.status !== "copied") {
    throw new Error(`Failed to overwrite ${dirName}`);
  }

  const localMd = await readLocalSkillMarkdown(res.localDir);
  const fm = parseFrontmatter(localMd.body);
  return {
    name: fm.name || skill.name,
    description: fm.description || skill.description,
    localDir: res.localDir,
  };
}

/**
 * Safely deletes a tracked skill directory only when it sits strictly inside `targetRoot`.
 */
export async function safeDeleteSkillDir(
  localDir: string,
  targetRoot: string,
  home: string,
): Promise<boolean> {
  const rootExpanded = expandPath(targetRoot, home);
  if (!rootExpanded) {
    throw new Error(`Refusing deletion: invalid target root "${targetRoot}"`);
  }
  const resolvedRoot = resolve(rootExpanded);
  const resolvedLocal = resolve(localDir);
  const resolvedHome = resolve(home);

  if (
    resolvedLocal === "/" ||
    resolvedLocal === resolvedHome ||
    resolvedLocal === resolvedRoot ||
    !within(resolvedLocal, resolvedRoot)
  ) {
    throw new Error(`Refusing deletion outside configured target root: "${localDir}"`);
  }

  const info = await lstat(resolvedLocal).catch(() => null);
  if (!info) return false;
  if (info.isSymbolicLink()) {
    throw new Error(`Refusing deletion of symlink at "${localDir}"`);
  }
  await rm(resolvedLocal, { recursive: true, force: true });
  return true;
}

/**
 * Reads `<localDir>/SKILL.md` capped at 256 KiB.
 */
export async function readLocalSkillMarkdown(
  localDir: string,
): Promise<{ body: string; truncated: boolean }> {
  const filePath = join(localDir, "SKILL.md");
  const handle = await open(filePath, "r");
  try {
    const info = await handle.stat();
    const toRead = Math.min(info.size, MAX_SKILL_BYTES);
    const buffer = Buffer.alloc(toRead);
    let offset = 0;
    while (offset < toRead) {
      const { bytesRead } = await handle.read(buffer, offset, toRead - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return {
      body: buffer.subarray(0, offset).toString("utf8"),
      truncated: info.size > MAX_SKILL_BYTES,
    };
  } finally {
    await handle.close();
  }
}

/**
 * Lists branch and tag names of a repository without cloning it.
 */
export async function listRemoteRefs(
  source: string,
  env?: GitSkillEnv,
): Promise<{ branches: string[]; tags: string[] }> {
  const repoUrl = resolveRepoUrl(source, env);
  const timeoutMs = env?.gitTimeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
  const out = await runGit(["ls-remote", "--heads", "--tags", repoUrl], { timeoutMs });
  const branches: string[] = [];
  const tags: string[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^[0-9a-f]{40,}\s+refs\/(heads|tags)\/(.+?)(\^\{\})?$/i.exec(line.trim());
    if (!m) continue;
    const [, kind, name, peeled] = m;
    if (peeled) continue;
    if (kind === "heads") {
      if (!branches.includes(name)) branches.push(name);
    } else if (!tags.includes(name)) {
      tags.push(name);
    }
  }
  return { branches, tags };
}

function depsForGithubUrl(env?: GitSkillEnv): ResolveGithubTargetDeps {
  const fetcher = env?.fetchRawFile ?? defaultFetchRawFile;
  return {
    listRefs: (source) => listRemoteRefs(source, env),
    readFile: (source, commitSha, filePath) => fetcher(source, commitSha, filePath),
    resolveHead: (source, ref) => lsRemoteHead(source, ref || undefined, env),
    listSkillPaths: async (source) => {
      const tmp = await mkdtempSafe("skills-sh-url-list-");
      try {
        await cloneBloblessNoCheckout(source, undefined, tmp, env);
        return await listSkillMdPaths(tmp, env?.gitTimeoutMs);
      } finally {
        await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      }
    },
    parseName: (markdown) => parseFrontmatter(markdown),
  };
}

/**
 * Resolves a pasted GitHub URL (repository, folder, or SKILL.md) into a verifiable target.
 */
export async function inspectGithubUrl(
  url: string,
  env?: GitSkillEnv,
): Promise<{ target: GithubSkillTarget; body: string }> {
  return resolveGithubSkillTarget(url, depsForGithubUrl(env));
}

/**
 * Downloads the exact commit and skill directory shown in the GitHub URL preview.
 */
export async function downloadGithubUrl(
  input: {
    target: GithubSkillTarget;
    targetDir: string;
    dirName?: string;
    overwrite: boolean;
  },
  home: string,
  env?: GitSkillEnv,
): Promise<DownloadSkillOutcome | { status: "preview_unavailable" }> {
  const { target } = input;
  const repoUrl = resolveRepoUrl(target.source, env);
  if (!/^[0-9a-f]{40}$/.test(target.commitSha)) {
    throw new Error("Invalid preview commit SHA.");
  }
  if (target.subpath !== "." && target.subpath.split("/").some(
    (segment) => !segment || segment === "." || segment === ".." ||
      segment.toLowerCase() === ".git" || /[\\\0]/.test(segment),
  )) {
    throw new Error("Invalid preview directory.");
  }
  const targetRootExpanded = expandPath(input.targetDir, home);
  if (!targetRootExpanded) {
    throw new Error(
      `Target directory must be an absolute path or start with "~/": "${input.targetDir}"`,
    );
  }
  const chosenDirName = input.dirName?.trim() ? input.dirName.trim() : target.dirName;
  if (!isSafeDirName(chosenDirName)) {
    throw new Error(`Invalid folder name: "${chosenDirName}"`);
  }
  const candidateLocalDir = join(targetRootExpanded, chosenDirName);
  if (!input.overwrite) {
    const exists = await lstat(candidateLocalDir).then(() => true).catch(() => false);
    if (exists) {
      return {
        status: "exists",
        targetDir: input.targetDir.trim(),
        dirName: chosenDirName,
        localDir: candidateLocalDir,
      };
    }
  }

  const tmpDir = await mkdtempSafe("skills-sh-url-dl-");
  try {
    const gitOptions = { cwd: tmpDir, timeoutMs: env?.gitTimeoutMs };
    await runGit(["init"], gitOptions);
    const srcSubDir = target.subpath === "." ? tmpDir : join(tmpDir, target.subpath);
    let commitSha: string;
    let treeSha: string | null;
    try {
      await runGit(["fetch", "--depth=1", "--no-tags", repoUrl, target.commitSha], gitOptions);
      commitSha = (await runGit(["rev-parse", "FETCH_HEAD^{commit}"], gitOptions)).trim();
      if (commitSha !== target.commitSha) return { status: "preview_unavailable" };
      await runGit(["update-ref", "--no-deref", "HEAD", commitSha], gitOptions);
      await runGit(["--literal-pathspecs", "checkout", "HEAD", "--", target.subpath], gitOptions);
      treeSha = await treeShaForSubpath(tmpDir, target.subpath, env?.gitTimeoutMs);
      if (!treeSha || !(await lstat(join(srcSubDir, "SKILL.md"))).isFile()) {
        return { status: "preview_unavailable" };
      }
    } catch {
      return { status: "preview_unavailable" };
    }
    const copied = await copyCleanSubpathAtomic(srcSubDir, targetRootExpanded, chosenDirName, {
      overwrite: input.overwrite,
    });
    if (copied.status === "exists") {
      return {
        status: "exists",
        targetDir: input.targetDir.trim(),
        dirName: chosenDirName,
        localDir: copied.localDir,
      };
    }
    return {
      status: "downloaded",
      payload: {
        source: target.source,
        skillId: target.dirName,
        name: target.name,
        description: target.description,
        branch: target.branch,
        subpath: target.subpath,
        commitSha,
        treeSha,
        targetRoot: input.targetDir.trim(),
        dirName: chosenDirName,
        localDir: copied.localDir,
      },
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
