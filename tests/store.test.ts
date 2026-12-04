import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { readSkillHubSources } from "../server/path-complete";
import { createPluginStore, defaultDataDir } from "../server/store";
import type { InstalledSkill } from "../shared/contracts";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("store and Skill Hub integration", () => {
  it("reads Skill Hub sources from config.json and seeds initial target directories", async () => {
    const home = await makeTempDir("skills-sh-store-home-");
    const hubConfigDir = join(home, ".config", "paseo-skill-hub");
    await mkdir(hubConfigDir, { recursive: true });
    await writeFile(
      join(hubConfigDir, "config.json"),
      JSON.stringify({
        version: 2,
        values: {
          sources: ["/Users/demo/Skills", "/Users/demo/MoreSkills"],
        },
      }),
      "utf8",
    );

    const detected = await readSkillHubSources(home, "darwin", {});
    assert.deepEqual(detected, ["/Users/demo/Skills", "/Users/demo/MoreSkills"]);

    const store = createPluginStore({
      dataDir: defaultDataDir(home, "darwin", {}),
      home,
      readSkillHubSources: () => readSkillHubSources(home, "darwin", {}),
    });

    const snap = await store.readSnapshot();
    assert.equal(snap.configRevision, "missing");
    assert.equal(snap.config.defaultTargetDir, "/Users/demo/Skills");
    assert.deepEqual(snap.config.targetDirs, [
      "/Users/demo/Skills",
      "/Users/demo/MoreSkills",
    ]);
    assert.deepEqual(snap.skillHubSources, [
      "/Users/demo/Skills",
      "/Users/demo/MoreSkills",
    ]);
  });

  it("enforces optimistic concurrency on writeConfig and persists installed skills", async () => {
    const home = await makeTempDir("skills-sh-store-conc-");
    const skillDir = join(home, "Skills", "demo");
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, "SKILL.md"), "---\nname: demo\n---\n", "utf8");

    const store = createPluginStore({
      dataDir: join(home, ".config", "paseo-skills-sh"),
      home,
      readSkillHubSources: async () => [],
    });

    const initial = await store.readSnapshot();
    const res1 = await store.writeConfig(initial.configRevision, {
      ...initial.config,
      checkIntervalMinutes: 30,
      autoPull: true,
    });
    assert.equal(res1.status, "saved");
    if (res1.status !== "saved") throw new Error("expected saved");
    assert.equal(res1.snapshot.config.checkIntervalMinutes, 30);
    assert.equal(res1.snapshot.config.autoPull, true);

    // Stale revision must be rejected with conflict
    const staleRes = await store.writeConfig(initial.configRevision, {
      ...initial.config,
      checkIntervalMinutes: 15,
    });
    assert.equal(staleRes.status, "conflict");

    // Installed CRUD & disk reconciliation
    const notifications: number[] = [];
    const unsub = store.subscribe((snap) => notifications.push(snap.installed.length));

    const skill: InstalledSkill = {
      id: "s-1",
      source: "acme/skills",
      skillId: "demo",
      name: "demo",
      description: "Demo",
      branch: "main",
      subpath: "skills/demo",
      commitSha: "a".repeat(40),
      treeSha: "b".repeat(40),
      checkedRepoSha: "a".repeat(40),
      targetRoot: join(home, "Skills"),
      dirName: "demo",
      localDir: skillDir,
      autoUpdate: "inherit",
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastCheckedAt: new Date().toISOString(),
      updateStatus: "up_to_date",
      availableCommitSha: null,
      availableTreeSha: null,
      lastError: null,
      lastNotifiedRef: null,
    };

    await store.upsertInstalled(skill);
    assert.equal((await store.readInstalled()).length, 1);

    // Remove local files -> reconcile marks missing_local
    await rm(skillDir, { recursive: true, force: true });
    const reconciled = await store.reconcileDiskStatus();
    assert.equal(reconciled[0].updateStatus, "missing_local");

    await store.removeInstalled("s-1");
    assert.equal((await store.readInstalled()).length, 0);
    assert.ok(notifications.length >= 2);
    unsub();
  });
});
