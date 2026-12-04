import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { downloadSkill, type GitSkillEnv } from "../server/git-skills";
import { createPluginStore } from "../server/store";
import { createUpdateScheduler, type UpdateNotificationInput } from "../server/updater";
import type { InstalledSkill } from "../shared/contracts";

const tempRoots: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

function gitSync(args: string[], cwd?: string): string {
  return execFileSync("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    encoding: "utf8",
  }).trim();
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("update scheduler and monorepo update checks", () => {
  it("groups by repo, detects subpath-only changes, deduplicates notifications, and supports manual + auto-pull updates", async () => {
    const root = await makeTempDir("skills-sh-updater-");
    const bare = join(root, "origin.git");
    const work = join(root, "work");
    const home = join(root, "home");
    const targetRoot = join(home, "Skills");
    await mkdir(targetRoot, { recursive: true });

    gitSync(["init", "--bare", bare]);
    gitSync(["clone", bare, work]);
    gitSync(["config", "user.email", "test@example.com"], work);
    gitSync(["config", "user.name", "Test User"], work);

    await mkdir(join(work, "skills/alpha"), { recursive: true });
    await mkdir(join(work, "skills/beta"), { recursive: true });
    await writeFile(join(work, "skills/alpha/SKILL.md"), "---\nname: alpha\n---\nAlpha v1", "utf8");
    await writeFile(join(work, "skills/beta/SKILL.md"), "---\nname: beta\n---\nBeta v1", "utf8");
    gitSync(["add", "."], work);
    gitSync(["commit", "-m", "v1"], work);
    gitSync(["push", "origin", "HEAD:main"], work);
    gitSync(["symbolic-ref", "HEAD", "refs/heads/main"], bare);

    const gitEnv: GitSkillEnv = {
      repoUrlForSource: () => `file://${bare}`,
      fetchRawFile: async () => null,
    };

    const store = createPluginStore({
      dataDir: join(home, ".config", "paseo-skills-sh"),
      home,
      readSkillHubSources: async () => [],
    });

    const dlAlpha = await downloadSkill(
      { source: "acme/mono", skillId: "alpha", targetDir: targetRoot, overwrite: false },
      home,
      gitEnv,
    );
    const dlBeta = await downloadSkill(
      { source: "acme/mono", skillId: "beta", targetDir: targetRoot, overwrite: false },
      home,
      gitEnv,
    );
    if (dlAlpha.status !== "downloaded" || dlBeta.status !== "downloaded") {
      throw new Error("expected initial downloads");
    }

    const now = new Date().toISOString();
    const toRecord = (id: string, payload: typeof dlAlpha.payload): InstalledSkill => ({
      id,
      ...payload,
      checkedRepoSha: payload.commitSha,
      autoUpdate: "inherit",
      installedAt: now,
      updatedAt: now,
      lastCheckedAt: now,
      updateStatus: "up_to_date",
      availableCommitSha: null,
      availableTreeSha: null,
      lastError: null,
      lastNotifiedRef: null,
    });

    await store.upsertInstalled(toRecord("alpha-1", dlAlpha.payload));
    await store.upsertInstalled(toRecord("beta-1", dlBeta.payload));

    const sentNotifications: UpdateNotificationInput[] = [];
    const scheduler = createUpdateScheduler({
      store,
      home,
      gitEnv,
      initialDelayMs: 60_000,
      sendNotification: async (input) => {
        sentNotifications.push(input);
      },
    });

    // Commit change ONLY to skills/alpha
    await writeFile(join(work, "skills/alpha/SKILL.md"), "---\nname: alpha\n---\nAlpha v2", "utf8");
    gitSync(["add", "."], work);
    gitSync(["commit", "-m", "alpha v2"], work);
    gitSync(["push", "origin", "HEAD:main"], work);

    // 1. Check in subpath mode with autoPull=false: alpha pending, beta stays up_to_date
    const run1 = await scheduler.checkNow({ isScheduled: true });
    assert.equal(run1.checked, 2);
    assert.equal(run1.updatesAvailable, 1);
    assert.equal(run1.autoUpdated, 0);
    assert.equal(sentNotifications.length, 1);
    assert.match(sentNotifications[0].title, /alpha/i);

    const alphaAfter1 = run1.snapshot.installed.find((s) => s.id === "alpha-1")!;
    const betaAfter1 = run1.snapshot.installed.find((s) => s.id === "beta-1")!;
    assert.equal(alphaAfter1.updateStatus, "update_available");
    assert.equal(betaAfter1.updateStatus, "up_to_date");

    // 2. Second check without new commit must NOT send duplicate notification
    const run2 = await scheduler.checkNow({ isScheduled: true });
    assert.equal(run2.updatesAvailable, 1);
    assert.equal(sentNotifications.length, 1);

    // 3. Manual update of alpha pulls v2 to disk
    const applied = await scheduler.applyUpdates(["alpha-1"]);
    assert.deepEqual(applied.updated, ["alpha-1"]);
    assert.equal(applied.failed.length, 0);
    assert.match(await readFile(join(dlAlpha.payload.localDir, "SKILL.md"), "utf8"), /Alpha v2/);
    assert.equal(
      applied.snapshot.installed.find((s) => s.id === "alpha-1")!.updateStatus,
      "up_to_date",
    );

    // 4. Commit change to skills/beta + enable global autoPull -> scheduled check auto-pulls beta
    const cfgSnap = await store.readSnapshot();
    const saved = await store.writeConfig(cfgSnap.configRevision, {
      ...cfgSnap.config,
      autoPull: true,
    });
    assert.equal(saved.status, "saved");

    await writeFile(join(work, "skills/beta/SKILL.md"), "---\nname: beta\n---\nBeta v2", "utf8");
    gitSync(["add", "."], work);
    gitSync(["commit", "-m", "beta v2"], work);
    gitSync(["push", "origin", "HEAD:main"], work);

    const run3 = await scheduler.checkNow({ isScheduled: true });
    assert.equal(run3.autoUpdated, 1);
    assert.equal(run3.updatesAvailable, 0);
    assert.match(await readFile(join(dlBeta.payload.localDir, "SKILL.md"), "utf8"), /Beta v2/);
    assert.equal(sentNotifications.length, 2);

    // 5. Switch trackMode to "repo" + disable autoPull -> unrelated root commit flags both
    const snap4 = await store.readSnapshot();
    await store.writeConfig(snap4.configRevision, {
      ...snap4.config,
      autoPull: false,
      trackMode: "repo",
    });
    await writeFile(join(work, "README.md"), "repo bump", "utf8");
    gitSync(["add", "."], work);
    gitSync(["commit", "-m", "root readme"], work);
    gitSync(["push", "origin", "HEAD:main"], work);

    const run4 = await scheduler.checkNow({ isScheduled: true });
    assert.equal(run4.updatesAvailable, 2);

    scheduler.start();
    scheduler.syncSchedule(30);
    scheduler.stop();
  });
});
