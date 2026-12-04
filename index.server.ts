import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  checkUpdatesRpc,
  completePathRpc,
  configWriteRpc,
  downloadRpc,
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
  downloadSkill,
  previewRemoteSkill,
  readLocalSkillMarkdown,
  safeDeleteSkillDir,
} from "./server/git-skills";
import { completePath } from "./server/path-complete";
import { searchSkills } from "./server/skills-sh";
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

  server.handle(searchRpc, ({ query, limit, browse }) =>
    searchSkills({ query, limit, browse }),
  );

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

  server.handle(downloadRpc, async (input) => {
    const result = await downloadSkill(
      {
        source: input.source,
        skillId: input.skillId,
        name: input.name,
        targetDir: input.targetDir,
        dirName: input.dirName,
        overwrite: input.overwrite,
      },
      home,
    );

    if (result.status === "exists") {
      return result;
    }

    const now = new Date().toISOString();
    const existingList = await store.readInstalled();
    const existing = existingList.find(
      (item) =>
        item.localDir === result.payload.localDir ||
        (item.source === result.payload.source &&
          item.skillId === result.payload.skillId &&
          item.targetRoot === result.payload.targetRoot),
    );

    const record: InstalledSkill = {
      id: existing?.id ?? randomUUID(),
      source: result.payload.source,
      skillId: result.payload.skillId,
      name: result.payload.name,
      description: result.payload.description,
      installs: input.installs ?? existing?.installs,
      branch: result.payload.branch,
      subpath: result.payload.subpath,
      commitSha: result.payload.commitSha,
      treeSha: result.payload.treeSha,
      checkedRepoSha: result.payload.commitSha,
      targetRoot: result.payload.targetRoot,
      dirName: result.payload.dirName,
      localDir: result.payload.localDir,
      autoUpdate: input.autoUpdate,
      installedAt: existing?.installedAt ?? now,
      updatedAt: now,
      lastCheckedAt: now,
      updateStatus: "up_to_date",
      availableCommitSha: null,
      availableTreeSha: null,
      lastError: null,
      lastNotifiedRef: null,
    };

    await store.ensureTargetDirRegistered(result.payload.targetRoot);
    await store.upsertInstalled(record);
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
