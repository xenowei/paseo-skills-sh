import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  type CheckerStatus,
  type ConfigWriteResult,
  type InstalledSkill,
  installedSkillSchema,
  type PluginConfig,
  pluginConfigSchema,
  type PluginSnapshot,
} from "../shared/contracts";
import { displayHomePath, readSkillHubSources, resolveUserConfigRoot } from "./path-complete";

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

/**
 * Serialized, atomic JSON store for plugin configuration and tracked skills.
 */
export function createPluginStore(options: PluginStoreOptions): PluginStore {
  const { dataDir, home } = options;
  const configPath = join(dataDir, CONFIG_FILE);
  const installedPath = join(dataDir, INSTALLED_FILE);
  const displayConfigPath = displayHomePath(configPath, home);
  const loadHubSources = options.readSkillHubSources ?? (() => readSkillHubSources(home));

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

  function normalizeConfigValues(rawValues: PluginConfig, skillHubSources: string[]): PluginConfig {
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
    void skillHubSources;
    return {
      ...rawValues,
      defaultTargetDir,
      targetDirs,
    };
  }

  async function readConfigInternal(skillHubSources: string[]): Promise<{
    config: PluginConfig;
    revision: string;
  }> {
    const stored = await readRaw(configPath);
    if (stored.raw === null) {
      const defaults = pluginConfigSchema.parse({});
      const seeded: PluginConfig =
        skillHubSources.length > 0
          ? {
              ...defaults,
              defaultTargetDir: skillHubSources[0],
              targetDirs: [...skillHubSources],
            }
          : defaults;
      return { config: seeded, revision: "missing" };
    }

    const envelope = configEnvelopeSchema.parse(JSON.parse(stored.raw));
    if (envelope.version > STORE_VERSION) {
      throw new Error("Config was saved by a newer plugin version");
    }
    const parsed = pluginConfigSchema.parse(envelope.values ?? {});
    return {
      config: normalizeConfigValues(parsed, skillHubSources),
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
    const skillHubSources = await loadHubSources().catch(() => []);
    const [{ config, revision }, installed] = await Promise.all([
      readConfigInternal(skillHubSources),
      readInstalledInternal(),
    ]);
    return {
      config,
      configRevision: revision,
      configPath: displayConfigPath,
      home,
      skillHubSources,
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
        const sources = await loadHubSources().catch(() => []);
        return readConfigInternal(sources);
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
          const sources = await loadHubSources().catch(() => []);
          parsed = normalizeConfigValues(pluginConfigSchema.parse(values), sources);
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
        const sources = await loadHubSources().catch(() => []);
        const current = await readConfigInternal(sources);
        const alreadyHas = current.config.targetDirs.includes(trimmed);
        const hasDefault = Boolean(current.config.defaultTargetDir.trim());
        if (alreadyHas && hasDefault && current.revision !== "missing") return;
        const nextConfig = normalizeConfigValues(
          {
            ...current.config,
            defaultTargetDir: hasDefault ? current.config.defaultTargetDir : trimmed,
            targetDirs: alreadyHas
              ? current.config.targetDirs
              : [...current.config.targetDirs, trimmed],
          },
          sources,
        );
        await writeAtomicJson(configPath, { version: STORE_VERSION, values: nextConfig });
        await emitSnapshotInternal();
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
