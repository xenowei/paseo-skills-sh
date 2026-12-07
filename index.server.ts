import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  addFromGithubUrlRpc,
  checkUpdatesRpc,
  completePathRpc,
  configWriteRpc,
  downloadRpc,
  inspectGithubUrlRpc,
  type InstalledSkill,
  previewRpc,
  readLocalSkillRpc,
  removeSkillRpc,
  searchRpc,
  setSkillAutoUpdateRpc,
  stateReadRpc,
  stateWatchSub,
  updateSkillsRpc,
} from "./shared/contracts";
import {
  type DownloadedSkillPayload,
  downloadGithubUrl,
  downloadSkill,
  inspectGithubUrl,
  previewRemoteSkill,
  readLocalSkillMarkdown,
  safeDeleteSkillDir,
} from "./server/git-skills";
import { completePath } from "./server/path-complete";
import { searchSkills } from "./server/skills-sh";
import { searchSkillsMp } from "./server/skillsmp";
import { createPluginStore, defaultDataDir } from "./server/store";
import { createUpdateScheduler } from "./server/updater";

export default function contribute(server: PluginServerContext) {
  const home = homedir();
  const store = createPluginStore({
    dataDir: defaultDataDir(home),
    home,
  });

  const scheduler = createUpdateScheduler({
    store,
    home,
    sendNotification: async (input) => {
      await server.notifications.send(input);
    },
  });

  scheduler.start();

  /**
   * Writes the install record for a freshly copied skill. Shared by the catalog download and
   * the GitHub-URL add so both paths keep identical tracking (branch, subpath, SHAs).
   */
  async function recordDownloadedSkill(
    payload: DownloadedSkillPayload,
    autoUpdate: InstalledSkill["autoUpdate"],
    installs?: number,
  ): Promise<InstalledSkill> {
    const now = new Date().toISOString();
    const existingList = await store.readInstalled();
    const existing = existingList.find(
      (item) =>
        item.localDir === payload.localDir ||
        (item.source === payload.source &&
          item.skillId === payload.skillId &&
          item.targetRoot === payload.targetRoot),
    );

    const record: InstalledSkill = {
      id: existing?.id ?? randomUUID(),
      source: payload.source,
      skillId: payload.skillId,
      name: payload.name,
      description: payload.description,
      installs: installs ?? existing?.installs,
      branch: payload.branch,
      subpath: payload.subpath,
      commitSha: payload.commitSha,
      treeSha: payload.treeSha,
      checkedRepoSha: payload.commitSha,
      targetRoot: payload.targetRoot,
      dirName: payload.dirName,
      localDir: payload.localDir,
      autoUpdate,
      installedAt: existing?.installedAt ?? now,
      updatedAt: now,
      lastCheckedAt: now,
      updateStatus: "up_to_date",
      availableCommitSha: null,
      availableTreeSha: null,
      lastError: null,
      lastNotifiedRef: null,
    };

    await store.ensureTargetDirRegistered(payload.targetRoot);
    await store.upsertInstalled(record);
    return record;
  }

  server.handle(stateReadRpc, async () => {
    await store.reconcileDiskStatus().catch(() => undefined);
    return store.readSnapshot();
  });

  server.handle(stateWatchSub, (_input, { push, signal }) => {
    const unsubscribe = store.subscribe((snapshot) => {
      void push(snapshot);
    });
    signal.addEventListener("abort", unsubscribe, { once: true });
    void store.readSnapshot().then((snapshot) => {
      if (!signal.aborted) {
        void push(snapshot);
      }
    });
  });

  server.handle(configWriteRpc, async ({ revision, values }) => {
    const result = await store.writeConfig(revision, values);
    if (result.status === "saved") {
      scheduler.syncSchedule(result.snapshot.config.checkIntervalMinutes);
    }
    return result;
  });

  server.handle(searchRpc, async ({ query, limit, browse, origin }) => {
    if (origin === "skillsmp") {
      const { config } = await store.readConfigState();
      // SkillsMP rejects calls without `q` or `creator`; there is no browse list to fall back on.
      if (query.trim().length < 2) {
        return { query, mode: "search" as const, skills: [] };
      }
      const result = await searchSkillsMp({
        query,
        limit: Math.min(limit, 50),
        apiKey: config.skillsmpApiKey,
      });
      return {
        query,
        mode: "search" as const,
        skills: result.skills,
        durationMs: result.durationMs,
      };
    }
    return searchSkills({ query, limit, browse });
  });

  server.handle(previewRpc, ({ source, skillId, name, branch }) =>
    previewRemoteSkill({ source, skillId, name, branch }),
  );

  server.handle(readLocalSkillRpc, async ({ id }) => {
    const installed = await store.readInstalled();
    const skill = installed.find((item) => item.id === id);
    if (!skill) {
      throw new Error(`Tracked skill not found: ${id}`);
    }
    const { body, truncated } = await readLocalSkillMarkdown(skill.localDir);
    return { body, truncated, localDir: skill.localDir };
  });

  server.handle(inspectGithubUrlRpc, async ({ url }) => {
    const { target, body } = await inspectGithubUrl(url);
    return {
      target,
      treeSha: "",
      body,
      truncated: Buffer.byteLength(body, "utf8") >= 256 * 1024,
      repoUrl: `https://github.com/${target.source}/tree/${target.commitSha}${
        target.subpath === "." ? "" : `/${target.subpath.split("/").map(encodeURIComponent).join("/")}`
      }`,
    };
  });

  server.handle(addFromGithubUrlRpc, async (input) => {
    const result = await downloadGithubUrl(
      {
        target: input.target,
        targetDir: input.targetDir,
        dirName: input.dirName,
        overwrite: input.overwrite,
      },
      home,
    );
    if (result.status !== "downloaded") {
      return result;
    }
    const record = await recordDownloadedSkill(result.payload, input.autoUpdate);
    const snapshot = await store.readSnapshot();
    return { status: "downloaded" as const, skill: record, snapshot };
  });

  server.handle(downloadRpc, async (input) => {
    const result = await downloadSkill(
      {
        source: input.source,
        skillId: input.skillId,
        name: input.name,
        subpath: input.subpath,
        targetDir: input.targetDir,
        dirName: input.dirName,
        overwrite: input.overwrite,
      },
      home,
    );

    if (result.status === "exists") {
      return result;
    }

    const record = await recordDownloadedSkill(result.payload, input.autoUpdate, input.installs);
    const snapshot = await store.readSnapshot();

    return {
      status: "downloaded" as const,
      skill: record,
      snapshot,
    };
  });

  server.handle(checkUpdatesRpc, ({ skillIds, autoPull }) =>
    scheduler.checkNow({ skillIds, autoPull }),
  );

  server.handle(updateSkillsRpc, ({ skillIds }) => scheduler.applyUpdates(skillIds));

  server.handle(setSkillAutoUpdateRpc, async ({ id, autoUpdate }) => {
    await store.patchInstalled((skills) =>
      skills.map((skill) => (skill.id === id ? { ...skill, autoUpdate } : skill)),
    );
    return store.readSnapshot();
  });

  server.handle(removeSkillRpc, async ({ id, deleteFiles }) => {
    const installed = await store.readInstalled();
    const target = installed.find((item) => item.id === id);
    if (!target) {
      return {
        removed: false,
        deletedFiles: false,
        snapshot: await store.readSnapshot(),
      };
    }

    let deletedFiles = false;
    if (deleteFiles) {
      deletedFiles = await safeDeleteSkillDir(target.localDir, target.targetRoot, home);
    }

    await store.removeInstalled(id);
    const snapshot = await store.readSnapshot();
    return { removed: true, deletedFiles, snapshot };
  });

  server.handle(completePathRpc, ({ path }) =>
    completePath(path, home).then((dirs) => ({ dirs })),
  );

  return () => {
    scheduler.stop();
  };
}
