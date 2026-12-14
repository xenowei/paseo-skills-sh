import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const languageChoiceSchema = z.enum(["system", "en", "zh-CN"]);
export type LanguageChoice = z.infer<typeof languageChoiceSchema>;

export const trackModeSchema = z.enum(["subpath", "repo"]);
export type TrackMode = z.infer<typeof trackModeSchema>;

export const autoUpdateModeSchema = z.enum(["inherit", "always", "manual"]);
export type AutoUpdateMode = z.infer<typeof autoUpdateModeSchema>;

export const updateStatusSchema = z.enum([
  "up_to_date",
  "update_available",
  "missing_local",
  "error",
]);
export type UpdateStatus = z.infer<typeof updateStatusSchema>;

export const CHECK_INTERVAL_OPTIONS = [0, 15, 30, 60, 360, 720, 1440] as const;
export type CheckIntervalMinutes = (typeof CHECK_INTERVAL_OPTIONS)[number];

export const deployTargetSchema = z.object({
  id: z.string().min(1),
  /** Optional display name; known directories get a built-in label when empty. */
  name: z.string().default(""),
  path: z.string(),
});
export type DeployTarget = z.infer<typeof deployTargetSchema>;

/**
 * Most agents read `~/.agents/skills`; Claude Code reads `~/.claude/skills`.
 * These two defaults therefore cover Claude Code, Codex, Pi, Oh My Pi, and Antigravity.
 */
export const DEFAULT_DEPLOY_TARGETS: DeployTarget[] = [
  { id: "shared", name: "", path: "~/.agents/skills" },
  { id: "claude", name: "", path: "~/.claude/skills" },
];

/**
 * User-level skills directories and the agents known to read them.
 * `name` is empty for the shared directory, whose label is translated by the client.
 */
export const KNOWN_DEPLOY_DIRS: readonly { path: string; name: string; readers: string }[] = [
  { path: "~/.agents/skills", name: "", readers: "Codex, Pi, Oh My Pi, Antigravity" },
  { path: "~/.claude/skills", name: "Claude Code", readers: "Claude Code" },
  { path: "~/.config/opencode/skills", name: "OpenCode", readers: "OpenCode" },
  { path: "~/.copilot/skills", name: "Copilot", readers: "Copilot" },
  { path: "~/.omp/agent/skills", name: "Oh My Pi", readers: "Oh My Pi" },
  { path: "~/.pi/agent/skills", name: "Pi", readers: "Pi" },
  { path: "~/.gemini/config/skills", name: "Antigravity", readers: "Antigravity" },
];

export function knownDeployDir(path: string) {
  const normalized = path.trim().replace(/[\\/]+$/, "");
  return KNOWN_DEPLOY_DIRS.find((dir) => dir.path === normalized);
}

/** Accepts `~`, `~/…`, POSIX absolute, and Windows absolute paths. */
export function looksAbsolutePath(path: string): boolean {
  return /^(~([\\/]|$)|\/|[A-Za-z]:[\\/]|\\\\)/.test(path.trim());
}

export const agyPermissionModeSchema = z.enum(["none", "read", "write"]);
export type AgyPermissionMode = z.infer<typeof agyPermissionModeSchema>;

export const agyAutoPermissionSchema = z.enum(["off", "read", "write"]);
export type AgyAutoPermission = z.infer<typeof agyAutoPermissionSchema>;

export const pluginConfigSchema = z.object({
  defaultTargetDir: z.string().default(""),
  targetDirs: z.array(z.string()).default([]),
  deployTargets: z.array(deployTargetSchema).default(DEFAULT_DEPLOY_TARGETS),
  checkIntervalMinutes: z.number().int().min(0).max(10080).default(60),
  autoPull: z.boolean().default(false),
  trackMode: trackModeSchema.default("subpath"),
  notifyOnUpdate: z.boolean().default(true),
  language: languageChoiceSchema.default("system"),
  /** Optional SkillsMP account key (sk_live_…); stored in the plugin config file. */
  skillsmpApiKey: z.string().default(""),
  /** Automatically sync Global agy directory allow rules for configured Skill Sources. */
  agyAutoPermission: agyAutoPermissionSchema.default("read"),
  /** Per-source permission mode overrides when auto-sync is enabled. */
  agyDirOverrides: z.record(z.string(), agyPermissionModeSchema).default({}),
});
export type PluginConfig = z.infer<typeof pluginConfigSchema>;

export const installedSkillSchema = z.object({
  id: z.string(),
  source: z.string(),
  skillId: z.string(),
  name: z.string(),
  description: z.string().default(""),
  installs: z.number().int().nonnegative().optional(),
  branch: z.string(),
  subpath: z.string(),
  commitSha: z.string(),
  treeSha: z.string(),
  checkedRepoSha: z.string(),
  targetRoot: z.string(),
  dirName: z.string(),
  localDir: z.string(),
  autoUpdate: autoUpdateModeSchema.default("inherit"),
  installedAt: z.string(),
  updatedAt: z.string(),
  lastCheckedAt: z.string(),
  updateStatus: updateStatusSchema,
  availableCommitSha: z.string().nullable(),
  availableTreeSha: z.string().nullable(),
  lastError: z.string().nullable(),
  lastNotifiedRef: z.string().nullable(),
});
export type InstalledSkill = z.infer<typeof installedSkillSchema>;

export const checkSummarySchema = z.object({
  checked: z.number().int().nonnegative(),
  updatesAvailable: z.number().int().nonnegative(),
  autoUpdated: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
});
export type CheckSummary = z.infer<typeof checkSummarySchema>;

export const checkerStatusSchema = z.object({
  checking: z.boolean(),
  lastRunAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  lastError: z.string().nullable(),
  lastSummary: checkSummarySchema.nullable(),
});
export type CheckerStatus = z.infer<typeof checkerStatusSchema>;

export const pluginSnapshotSchema = z.object({
  config: pluginConfigSchema,
  configRevision: z.string(),
  configPath: z.string(),
  home: z.string(),
  skillHubSources: z.array(z.string()),
  installed: z.array(installedSkillSchema),
  checker: checkerStatusSchema,
});
export type PluginSnapshot = z.infer<typeof pluginSnapshotSchema>;

export const searchSkillSchema = z.object({
  id: z.string(),
  source: z.string(),
  skillId: z.string(),
  name: z.string(),
  installs: z.number().int().nonnegative(),
  /** Where the result came from; `installs` is a star count when the origin is SkillsMP. */
  origin: z.enum(["skills-sh", "skillsmp"]).default("skills-sh"),
  stars: z.number().int().nonnegative().optional(),
  /** Repository-relative folder of SKILL.md when the catalog reports it. */
  subpath: z.string().optional(),
});
export type SearchSkill = z.infer<typeof searchSkillSchema>;

export const configWriteResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("saved"),
    snapshot: pluginSnapshotSchema,
  }),
  z.object({
    status: z.literal("conflict"),
    error: z.string(),
  }),
  z.object({
    status: z.literal("invalid"),
    error: z.string(),
  }),
]);
export type ConfigWriteResult = z.infer<typeof configWriteResultSchema>;

export const previewSkillResultSchema = z.object({
  source: z.string(),
  skillId: z.string(),
  name: z.string(),
  description: z.string(),
  branch: z.string(),
  subpath: z.string(),
  commitSha: z.string(),
  treeSha: z.string(),
  dirName: z.string(),
  body: z.string(),
  truncated: z.boolean(),
  repoUrl: z.string(),
  skillsShUrl: z.string(),
});
export type PreviewSkillResult = z.infer<typeof previewSkillResultSchema>;

export const githubSkillTargetSchema = z.object({
  source: z.string(),
  branch: z.string(),
  ref: z.string(),
  commitSha: z.string(),
  subpath: z.string(),
  dirName: z.string(),
  name: z.string(),
  description: z.string(),
});
export type GithubSkillTarget = z.infer<typeof githubSkillTargetSchema>;

export const downloadResultSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("downloaded"),
    skill: installedSkillSchema,
    snapshot: pluginSnapshotSchema,
  }),
  z.object({
    status: z.literal("exists"),
    targetDir: z.string(),
    dirName: z.string(),
    localDir: z.string(),
  }),
]);
export type DownloadResult = z.infer<typeof downloadResultSchema>;

export const stateReadRpc = defineRpc({
  name: "skills_sh.state.read",
  input: z.object({}),
  output: pluginSnapshotSchema,
});

export const stateWatchSub = defineSubscription({
  name: "skills_sh.state.watch",
  input: z.object({}),
  event: pluginSnapshotSchema,
});

export const configWriteRpc = defineRpc({
  name: "skills_sh.config.write",
  input: z.object({
    revision: z.string(),
    values: pluginConfigSchema,
  }),
  output: configWriteResultSchema,
});

export const searchRpc = defineRpc({
  name: "skills_sh.search",
  input: z.object({
    query: z.string().max(200),
    limit: z.number().int().min(1).max(100).default(30),
    browse: z.enum(["trending", "all-time"]).default("trending"),
    origin: z.enum(["skills-sh", "skillsmp"]).default("skills-sh"),
  }),
  output: z.object({
    query: z.string(),
    mode: z.enum(["search", "trending", "all-time"]),
    skills: z.array(searchSkillSchema),
    durationMs: z.number().optional(),
  }),
});

export const previewRpc = defineRpc({
  name: "skills_sh.preview",
  input: z.object({
    source: z.string(),
    skillId: z.string(),
    name: z.string().optional(),
    branch: z.string().optional(),
  }),
  output: previewSkillResultSchema,
});

export const readLocalSkillRpc = defineRpc({
  name: "skills_sh.local.read",
  input: z.object({
    id: z.string(),
  }),
  output: z.object({
    body: z.string(),
    truncated: z.boolean(),
    localDir: z.string(),
  }),
});

export const downloadRpc = defineRpc({
  name: "skills_sh.download",
  input: z.object({
    source: z.string(),
    skillId: z.string(),
    name: z.string().optional(),
    installs: z.number().int().nonnegative().optional(),
    subpath: z.string().optional(),
    targetDir: z.string().min(1),
    dirName: z.string().optional(),
    overwrite: z.boolean().default(false),
    autoUpdate: autoUpdateModeSchema.default("inherit"),
  }),
  output: downloadResultSchema,
});

export const inspectGithubUrlRpc = defineRpc({
  name: "skills_sh.github_url.inspect",
  input: z.object({
    url: z.string().min(1).max(2048),
  }),
  output: z.object({
    target: githubSkillTargetSchema,
    treeSha: z.string(),
    body: z.string(),
    truncated: z.boolean(),
    repoUrl: z.string(),
  }),
});

export const addFromGithubUrlRpc = defineRpc({
  name: "skills_sh.github_url.add",
  input: z.object({
    target: githubSkillTargetSchema,
    targetDir: z.string().min(1),
    dirName: z.string().optional(),
    overwrite: z.boolean().default(false),
    autoUpdate: autoUpdateModeSchema.default("inherit"),
  }),
  output: z.discriminatedUnion("status", [
    ...downloadResultSchema.options,
    z.object({ status: z.literal("preview_unavailable") }),
  ]),
});

export const checkUpdatesRpc = defineRpc({
  name: "skills_sh.updates.check",
  input: z.object({
    skillIds: z.array(z.string()).optional(),
    autoPull: z.boolean().default(false),
  }),
  output: z.object({
    checked: z.number().int().nonnegative(),
    updatesAvailable: z.number().int().nonnegative(),
    autoUpdated: z.number().int().nonnegative(),
    errors: z.number().int().nonnegative(),
    snapshot: pluginSnapshotSchema,
  }),
});

export const updateSkillsRpc = defineRpc({
  name: "skills_sh.updates.apply",
  input: z.object({
    skillIds: z.array(z.string()).min(1),
  }),
  output: z.object({
    updated: z.array(z.string()),
    failed: z.array(z.object({ id: z.string(), error: z.string() })),
    snapshot: pluginSnapshotSchema,
  }),
});

export const setSkillAutoUpdateRpc = defineRpc({
  name: "skills_sh.installed.set_auto_update",
  input: z.object({
    id: z.string(),
    autoUpdate: autoUpdateModeSchema,
  }),
  output: pluginSnapshotSchema,
});

export const removeSkillRpc = defineRpc({
  name: "skills_sh.installed.remove",
  input: z.object({
    id: z.string(),
    deleteFiles: z.boolean().default(false),
  }),
  output: z.object({
    removed: z.boolean(),
    deletedFiles: z.boolean(),
    snapshot: pluginSnapshotSchema,
  }),
});

export const completePathRpc = defineRpc({
  name: "skills_sh.path.complete",
  input: z.object({
    path: z.string().max(4096),
  }),
  output: z.object({
    dirs: z.array(z.string()),
  }),
});

/**
 * Deployment state of one skill in one agent target directory, read from disk:
 * - linked: `<target dir>/<skill dir name>` is a symlink to this skill
 * - none: nothing exists at that path
 * - conflict: a directory, file, or link to somewhere else occupies the path
 * - broken: a symlink whose target no longer exists occupies the path
 * - source: the path is the skill itself (the target dir contains the original)
 */
export const deployCellStateSchema = z.enum(["linked", "none", "conflict", "broken", "source"]);
export type DeployCellState = z.infer<typeof deployCellStateSchema>;

export const deployCellSchema = z.object({
  state: deployCellStateSchema,
  reason: z.enum(["directory", "file", "link", "error"]).optional(),
  target: z.string().optional(),
});
export type DeployCell = z.infer<typeof deployCellSchema>;

export const discoveredSkillSchema = z.object({
  path: z.string(),
  dirName: z.string(),
  name: z.string(),
  description: z.string(),
  source: z.string(),
  parent: z.string().nullable(),
  depth: z.number(),
  duplicate: z.boolean(),
  cells: z.record(z.string(), deployCellSchema),
});
export type DiscoveredSkill = z.infer<typeof discoveredSkillSchema>;

export const deployTargetStatusSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  dir: z.string().nullable(),
  exists: z.boolean(),
});
export type DeployTargetStatus = z.infer<typeof deployTargetStatusSchema>;

export const deploySourceStatusSchema = z.object({
  path: z.string(),
  dir: z.string().nullable(),
  exists: z.boolean(),
  count: z.number(),
  gitRoot: z.string().nullable(),
  gitBranch: z.string().nullable(),
});
export type DeploySourceStatus = z.infer<typeof deploySourceStatusSchema>;

export const brokenLinkSchema = z.object({
  targetId: z.string(),
  path: z.string(),
  target: z.string(),
});
export type BrokenLink = z.infer<typeof brokenLinkSchema>;

export const deployScanResultSchema = z.object({
  sources: z.array(deploySourceStatusSchema),
  targets: z.array(deployTargetStatusSchema),
  skills: z.array(discoveredSkillSchema),
  broken: z.array(brokenLinkSchema),
  truncated: z.boolean(),
  home: z.string(),
});
export type DeployScanResult = z.infer<typeof deployScanResultSchema>;

export const deployLinkOpSchema = z.object({
  action: z.enum(["deploy", "undeploy"]),
  skill: z.string(),
  targetId: z.string(),
});
export type DeployLinkOp = z.infer<typeof deployLinkOpSchema>;

export const MAX_DEPLOY_BATCH = 1000;

export const DEPLOY_ERROR_CODES = [
  "E_CONFIG",
  "E_TARGET",
  "E_TARGET_PATH",
  "E_SKILL_PATH",
  "E_SKILL_MISSING",
  "E_OUTSIDE",
  "E_NO_SKILL_MD",
  "E_OCCUPIED",
  "E_BROKEN",
  "E_SOURCE",
  "E_NOT_TARGET_DIR",
  "E_NOT_BROKEN",
  "E_NOT_SOURCE",
  "E_NOT_GIT",
] as const;
export type DeployErrorCode = (typeof DEPLOY_ERROR_CODES)[number];

export const deployScanRpc = defineRpc({
  name: "skills_sh.deploy.scan",
  input: z.object({}),
  output: deployScanResultSchema,
});

export const deployApplyRpc = defineRpc({
  name: "skills_sh.deploy.apply",
  input: z.object({ ops: z.array(deployLinkOpSchema).max(MAX_DEPLOY_BATCH) }),
  output: z.object({
    results: z.array(deployLinkOpSchema.extend({ ok: z.boolean(), error: z.string().optional() })),
  }),
});

export const deployPruneRpc = defineRpc({
  name: "skills_sh.deploy.prune",
  input: z.object({ paths: z.array(z.string()).max(MAX_DEPLOY_BATCH) }),
  output: z.object({
    removed: z.number(),
    errors: z.array(z.object({ path: z.string(), error: z.string() })),
  }),
});

export const deployReadSkillRpc = defineRpc({
  name: "skills_sh.deploy.read",
  input: z.object({ path: z.string() }),
  output: z.object({ body: z.string(), truncated: z.boolean() }),
});

export const deployPullRpc = defineRpc({
  name: "skills_sh.deploy.pull",
  input: z.object({ sources: z.array(z.string()).max(100) }),
  output: z.object({
    results: z.array(
      z.object({
        source: z.string(),
        ok: z.boolean(),
        changed: z.boolean(),
        message: z.string(),
      }),
    ),
  }),
});

export const agyBlockedBySchema = z.object({
  list: z.enum(["deny", "ask"]),
  rule: z.string(),
});
export type AgyBlockedBy = z.infer<typeof agyBlockedBySchema>;

export const agyDirPermissionSchema = z.object({
  source: z.string(),
  expandedPath: z.string().nullable(),
  rulePath: z.string().nullable(),
  exists: z.boolean(),
  directMode: agyPermissionModeSchema,
  effectiveMode: agyPermissionModeSchema,
  matchedRule: z.string().nullable(),
  blockedBy: agyBlockedBySchema.nullable(),
  readRule: z.string().nullable(),
  writeRule: z.string().nullable(),
});
export type AgyDirPermission = z.infer<typeof agyDirPermissionSchema>;

export const agyPermissionsStateSchema = z.object({
  settingsPath: z.string(),
  settingsExists: z.boolean(),
  error: z.string().nullable(),
  directories: z.array(agyDirPermissionSchema),
});
export type AgyPermissionsState = z.infer<typeof agyPermissionsStateSchema>;

export const agyPermissionsReadRpc = defineRpc({
  name: "skills_sh.agy.permissions.read",
  input: z.object({}),
  output: agyPermissionsStateSchema,
});

export const agyPermissionsSetRpc = defineRpc({
  name: "skills_sh.agy.permissions.set",
  input: z.object({
    source: z.string(),
    mode: agyPermissionModeSchema,
  }),
  output: agyPermissionsStateSchema,
});

export const agyPermissionsGrantAllRpc = defineRpc({
  name: "skills_sh.agy.permissions.grant_all",
  input: z.object({
    mode: z.enum(["read", "write"]),
  }),
  output: agyPermissionsStateSchema,
});

const GITHUB_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;

/**
 * Validates that a skills.sh `source` string is strictly `owner/repo` with safe GitHub path segments.
 */
export function isValidGithubSource(source: string): boolean {
  const parts = source.trim().split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!owner || !repo) return false;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  return GITHUB_SEGMENT_RE.test(owner) && GITHUB_SEGMENT_RE.test(repo);
}

/**
 * Normalizes a skill identifier or name into a single safe directory name without separators,
 * leading dots, or traversal segments.
 */
export function sanitizeDirName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[:\\/]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^\.+/, "")
    .replace(/^-+|-+$/g, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "skill";
  }
  return cleaned;
}

/**
 * Checks whether a user-supplied folder name is a single safe directory segment.
 */
export function isSafeDirName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return false;
  if (trimmed.startsWith(".")) return false;
  if (/[\\/\0]/.test(trimmed)) return false;
  return true;
}

/**
 * Resolves whether scheduled auto-pull applies to a tracked skill given global plugin config.
 */
export function effectiveAutoUpdate(
  skill: Pick<InstalledSkill, "autoUpdate">,
  config: Pick<PluginConfig, "autoPull">,
): boolean {
  if (skill.autoUpdate === "always") return true;
  if (skill.autoUpdate === "manual") return false;
  return config.autoPull;
}
