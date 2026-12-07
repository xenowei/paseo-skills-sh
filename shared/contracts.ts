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

export const pluginConfigSchema = z.object({
  defaultTargetDir: z.string().default(""),
  targetDirs: z.array(z.string()).default([]),
  checkIntervalMinutes: z.number().int().min(0).max(10080).default(60),
  autoPull: z.boolean().default(false),
  trackMode: trackModeSchema.default("subpath"),
  notifyOnUpdate: z.boolean().default(true),
  language: languageChoiceSchema.default("system"),
  /** Optional SkillsMP account key (sk_live_…); stored in the plugin config file. */
  skillsmpApiKey: z.string().default(""),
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
