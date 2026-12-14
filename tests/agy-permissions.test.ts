import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  createAgyPermissionsManager,
  defaultAgySettingsPath,
  extractFilePermissionRequest,
  formatAgyRule,
  isAntigravityProvider,
  normalizeAgyRulePath,
} from "../server/agy-permissions";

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

describe("Antigravity (agy) directory permissions manager", () => {
  it("handles missing settings.json cleanly and generates valid rules", async () => {
    const home = await makeTempDir("agy-perms-missing-");
    const skillsDir = join(home, "Skills");
    await mkdir(skillsDir, { recursive: true });
    const realSkillsDir = normalizeAgyRulePath(await realpath(skillsDir));

    const mgr = createAgyPermissionsManager({ home });
    assert.equal(mgr.settingsPath, defaultAgySettingsPath(home));

    const state = await mgr.readState(["~/Skills"]);
    assert.equal(state.settingsExists, false);
    assert.equal(state.error, null);
    assert.equal(state.directories.length, 1);
    assert.deepEqual(state.directories[0], {
      source: "~/Skills",
      expandedPath: join(home, "Skills"),
      rulePath: realSkillsDir,
      exists: true,
      directMode: "none",
      effectiveMode: "none",
      matchedRule: null,
      blockedBy: null,
      readRule: `read_file(${realSkillsDir})`,
      writeRule: `write_file(${realSkillsDir})`,
    });
  });

  it("writes read, upgrades to write without duplicates, preserves unrelated fields, and cleans up on none", async () => {
    const home = await makeTempDir("agy-perms-crud-");
    const skillsDir = join(home, "Skills");
    await mkdir(skillsDir, { recursive: true });
    const realSkillsDir = normalizeAgyRulePath(await realpath(skillsDir));

    const settingsPath = defaultAgySettingsPath(home);
    await mkdir(join(home, ".gemini", "antigravity-cli"), { recursive: true });
    await writeFile(
      settingsPath,
      JSON.stringify(
        {
          $schema: "https://antigravity.google/schemas/v1/settings.json",
          agentMode: "auto",
          customUnknownKey: { keepMe: true },
          permissions: {
            allow: ["command(git status)", "read_url(github.com)"],
            ask: ["command(git push)"],
            deny: ["write_file(/etc/passwd)"],
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const mgr = createAgyPermissionsManager({ home });

    // Set read
    const afterRead = await mgr.setDirectoryPermission(["~/Skills"], "~/Skills", "read");
    assert.equal(afterRead.settingsExists, true);
    assert.equal(afterRead.directories[0].directMode, "read");
    assert.equal(afterRead.directories[0].effectiveMode, "read");
    assert.equal(afterRead.directories[0].matchedRule, formatAgyRule("read_file", realSkillsDir));

    const rawAfterRead = JSON.parse(await readFile(settingsPath, "utf8")) as Record<string, unknown>;
    assert.equal(rawAfterRead.agentMode, "auto");
    assert.deepEqual(rawAfterRead.customUnknownKey, { keepMe: true });
    assert.deepEqual((rawAfterRead.permissions as { allow: string[] }).allow, [
      "command(git status)",
      "read_url(github.com)",
      `read_file(${realSkillsDir})`,
    ]);

    // Upgrade to write -> must replace read_file with write_file (no redundant duplicate)
    const afterWrite = await mgr.setDirectoryPermission(["~/Skills"], "~/Skills", "write");
    assert.equal(afterWrite.directories[0].directMode, "write");
    assert.equal(afterWrite.directories[0].effectiveMode, "write");
    const rawAfterWrite = JSON.parse(await readFile(settingsPath, "utf8")) as {
      permissions: { allow: string[]; ask: string[]; deny: string[] };
    };
    assert.deepEqual(rawAfterWrite.permissions.allow, [
      "command(git status)",
      "read_url(github.com)",
      `write_file(${realSkillsDir})`,
    ]);
    assert.deepEqual(rawAfterWrite.permissions.ask, ["command(git push)"]);
    assert.deepEqual(rawAfterWrite.permissions.deny, ["write_file(/etc/passwd)"]);

    // Set none -> removes rule while keeping unrelated allow/ask/deny intact
    const afterNone = await mgr.setDirectoryPermission(["~/Skills"], "~/Skills", "none");
    assert.equal(afterNone.directories[0].directMode, "none");
    assert.equal(afterNone.directories[0].effectiveMode, "none");
    const rawAfterNone = JSON.parse(await readFile(settingsPath, "utf8")) as {
      permissions: { allow: string[] };
    };
    assert.deepEqual(rawAfterNone.permissions.allow, [
      "command(git status)",
      "read_url(github.com)",
    ]);

    if (process.platform !== "win32") {
      const fileStat = await stat(settingsPath);
      assert.equal(fileStat.mode & 0o777, 0o600);
    }
  });

  it("removes empty allow and permissions objects when last rule is cleared", async () => {
    const home = await makeTempDir("agy-perms-sparse-");
    const skillsDir = join(home, "Skills");
    await mkdir(skillsDir, { recursive: true });
    const settingsPath = defaultAgySettingsPath(home);

    const mgr = createAgyPermissionsManager({ home });
    await mgr.setDirectoryPermission(["~/Skills"], "~/Skills", "read");
    if (process.platform !== "win32") {
      assert.equal((await stat(settingsPath)).mode & 0o777, 0o600);
    }
    await mgr.setDirectoryPermission(["~/Skills"], "~/Skills", "none");

    const parsed = JSON.parse(await readFile(settingsPath, "utf8")) as Record<string, unknown>;
    assert.equal("permissions" in parsed, false);
  });

  it("detects ancestor/wildcard inheritance and deny/ask overrides without setting directMode", async () => {
    const home = await makeTempDir("agy-perms-inherit-");
    const parentDir = join(home, "Paseo");
    const skillsDir = join(parentDir, "Skills");
    await mkdir(skillsDir, { recursive: true });
    const realParent = normalizeAgyRulePath(await realpath(parentDir));

    const settingsPath = defaultAgySettingsPath(home);
    await mkdir(join(home, ".gemini", "antigravity-cli"), { recursive: true });
    await writeFile(
      settingsPath,
      JSON.stringify({
        permissions: {
          allow: [`read_file(${realParent})`],
          ask: ["write_file(*)"],
          deny: [`read_file(${realParent})`],
        },
      }),
      "utf8",
    );

    const mgr = createAgyPermissionsManager({ home });
    const state = await mgr.readState(["~/Paseo/Skills"]);
    const dir = state.directories[0];
    assert.equal(dir.directMode, "none");
    assert.equal(dir.effectiveMode, "read");
    assert.equal(dir.matchedRule, `read_file(${realParent})`);
    assert.deepEqual(dir.blockedBy, {
      list: "deny",
      rule: `read_file(${realParent})`,
    });

    // Removing deny should fall back to ask override
    await writeFile(
      settingsPath,
      JSON.stringify({
        permissions: {
          allow: ["write_file(*)"],
          ask: [`read_file(${realParent})`],
        },
      }),
      "utf8",
    );
    const askState = await mgr.readState(["~/Paseo/Skills"]);
    assert.equal(askState.directories[0].directMode, "none");
    assert.equal(askState.directories[0].effectiveMode, "write");
    assert.deepEqual(askState.directories[0].blockedBy, {
      list: "ask",
      rule: `read_file(${realParent})`,
    });
  });

  it("canonicalizes symlinked source directories and cleans up both symlink and realpath rules", async () => {
    const home = await makeTempDir("agy-perms-symlink-");
    const realTarget = join(home, "actual-store", "skills");
    const linkSource = join(home, "LinkedSkills");
    await mkdir(realTarget, { recursive: true });
    await symlink(realTarget, linkSource);

    const canonical = normalizeAgyRulePath(await realpath(realTarget));
    const settingsPath = defaultAgySettingsPath(home);
    await mkdir(join(home, ".gemini", "antigravity-cli"), { recursive: true });
    await writeFile(
      settingsPath,
      JSON.stringify({
        permissions: {
          allow: [`read_file(${linkSource})`],
        },
      }),
      "utf8",
    );

    const mgr = createAgyPermissionsManager({ home });
    const before = await mgr.readState(["~/LinkedSkills"]);
    assert.equal(before.directories[0].rulePath, canonical);
    assert.equal(before.directories[0].directMode, "read");

    const after = await mgr.setDirectoryPermission(["~/LinkedSkills"], "~/LinkedSkills", "write");
    assert.equal(after.directories[0].directMode, "write");
    const parsed = JSON.parse(await readFile(settingsPath, "utf8")) as {
      permissions: { allow: string[] };
    };
    assert.deepEqual(parsed.permissions.allow, [`write_file(${canonical})`]);
  });

  it("rejects unconfigured sources and invalid rule characters", async () => {
    const home = await makeTempDir("agy-perms-reject-");
    const badDir = join(home, "Bad)Dir");
    await mkdir(badDir, { recursive: true });

    const mgr = createAgyPermissionsManager({ home });
    await assert.rejects(
      mgr.setDirectoryPermission(["~/Skills"], "~/Other", "read"),
      /E_NOT_SOURCE/,
    );

    const badState = await mgr.readState([badDir]);
    assert.equal(badState.directories[0].rulePath, null);
    assert.equal(badState.directories[0].readRule, null);
    await assert.rejects(mgr.setDirectoryPermission([badDir], badDir, "read"));
  });

  it("reports malformed settings.json and refuses to overwrite it", async () => {
    const home = await makeTempDir("agy-perms-corrupt-");
    const settingsPath = defaultAgySettingsPath(home);
    await mkdir(join(home, ".gemini", "antigravity-cli"), { recursive: true });
    const badRaw = "{ invalid json !!!";
    await writeFile(settingsPath, badRaw, "utf8");

    const mgr = createAgyPermissionsManager({ home });
    const state = await mgr.readState(["~/Skills"]);
    assert.equal(state.settingsExists, true);
    assert.ok(state.error);

    await assert.rejects(mgr.setDirectoryPermission(["~/Skills"], "~/Skills", "read"));
    assert.equal(await readFile(settingsPath, "utf8"), badRaw);
  });

  it("grantAllMissing upgrades only missing dirs without downgrading existing write permissions", async () => {
    const home = await makeTempDir("agy-perms-batch-");
    const dirA = join(home, "SkillsA");
    const dirB = join(home, "SkillsB");
    await mkdir(dirA, { recursive: true });
    await mkdir(dirB, { recursive: true });

    const mgr = createAgyPermissionsManager({ home });
    await mgr.setDirectoryPermission([dirA, dirB], dirA, "write");

    const afterGrant = await mgr.grantAllMissing([dirA, dirB], "read");
    assert.equal(afterGrant.directories[0].effectiveMode, "write");
    assert.equal(afterGrant.directories[1].effectiveMode, "read");

    const parsed = JSON.parse(await readFile(mgr.settingsPath, "utf8")) as {
      permissions: { allow: string[] };
    };
    const realA = normalizeAgyRulePath(await realpath(dirA));
    const realB = normalizeAgyRulePath(await realpath(dirB));
    assert.deepEqual(parsed.permissions.allow, [`write_file(${realA})`, `read_file(${realB})`]);
  });

  it("serializes concurrent permission updates without losing entries", async () => {
    const home = await makeTempDir("agy-perms-conc-");
    const dir1 = join(home, "Dir1");
    const dir2 = join(home, "Dir2");
    const dir3 = join(home, "Dir3");
    await Promise.all([mkdir(dir1), mkdir(dir2), mkdir(dir3)]);

    const sources = [dir1, dir2, dir3];
    const mgr = createAgyPermissionsManager({ home });
    await Promise.all([
      mgr.setDirectoryPermission(sources, dir1, "read"),
      mgr.setDirectoryPermission(sources, dir2, "write"),
      mgr.setDirectoryPermission(sources, dir3, "read"),
    ]);

    const finalState = await mgr.readState(sources);
    assert.deepEqual(
      finalState.directories.map((d) => d.effectiveMode),
      ["read", "write", "read"],
    );
  });

  it("syncSources creates 0600 rules, stays idempotent, respects overrides/downgrades, and protects shared realpaths on removal", async () => {
    const home = await makeTempDir("agy-perms-sync-");
    const dirA = join(home, "SkillsA");
    const dirB = join(home, "SkillsB");
    const dirC = join(home, "SkillsC");
    const aliasToA = join(home, "AliasToA");
    await Promise.all([mkdir(dirA), mkdir(dirB), mkdir(dirC)]);
    await symlink(dirA, aliasToA);

    const realA = normalizeAgyRulePath(await realpath(dirA));
    const realB = normalizeAgyRulePath(await realpath(dirB));
    const realC = normalizeAgyRulePath(await realpath(dirC));

    const mgr = createAgyPermissionsManager({ home });

    // off mode must not create or touch disk
    const offState = await mgr.syncSources({ configuredSources: [dirA], autoMode: "off" });
    assert.equal(offState.settingsExists, false);

    // Pre-grant dirA as write; auto read (enforceDowngrade=false) must NOT downgrade dirA
    await mgr.setDirectoryPermission([dirA, dirB, aliasToA], dirA, "write");
    const syncedRead = await mgr.syncSources({
      configuredSources: [dirA, dirB, dirC, aliasToA],
      autoMode: "read",
      overrides: { [dirC]: "none" },
    });
    assert.equal(syncedRead.directories[0].effectiveMode, "write");
    assert.equal(syncedRead.directories[1].effectiveMode, "read");
    assert.equal(syncedRead.directories[2].effectiveMode, "none");
    if (process.platform !== "win32") {
      assert.equal((await stat(mgr.settingsPath)).mode & 0o777, 0o600);
    }

    // Second sync with identical inputs must be a no-op (same inode, no rewrite)
    const statBefore = await stat(mgr.settingsPath);
    await mgr.syncSources({
      configuredSources: [dirA, dirB, dirC, aliasToA],
      autoMode: "read",
      overrides: { [dirC]: "none" },
    });
    const statAfter = await stat(mgr.settingsPath);
    assert.equal(statAfter.ino, statBefore.ino);

    // Removing aliasToA (which shares realpath with kept dirA) and dirB must preserve realA and remove realB
    await mgr.syncSources({
      configuredSources: [dirA, dirC],
      autoMode: "read",
      overrides: { [dirC]: "none" },
      removedSources: [aliasToA, dirB],
    });
    const rawAfterRemove = JSON.parse(await readFile(mgr.settingsPath, "utf8")) as {
      permissions: { allow: string[] };
    };
    assert.deepEqual(rawAfterRemove.permissions.allow, [`write_file(${realA})`]);

    // enforceDowngrade=true downgrades direct write to read when switching policy to read
    const downgraded = await mgr.syncSources({
      configuredSources: [dirA, dirB],
      autoMode: "read",
      enforceDowngrade: true,
    });
    assert.deepEqual(
      downgraded.directories.map((d) => d.directMode),
      ["read", "read"],
    );

    // autoMode="write" upgrades read/none directories
    const upgraded = await mgr.syncSources({
      configuredSources: [dirA, dirB],
      autoMode: "write",
    });
    assert.deepEqual(
      upgraded.directories.map((d) => d.effectiveMode),
      ["write", "write"],
    );
    const rawUpgraded = JSON.parse(await readFile(mgr.settingsPath, "utf8")) as {
      permissions: { allow: string[] };
    };
    assert.deepEqual(rawUpgraded.permissions.allow, [
      `write_file(${realA})`,
      `write_file(${realB})`,
    ]);
    assert.ok(realC);

    // Corrupt settings.json must not be overwritten by syncSources
    const corruptRaw = "{ not valid json";
    await writeFile(mgr.settingsPath, corruptRaw, "utf8");
    const errState = await mgr.syncSources({ configuredSources: [dirA], autoMode: "read" });
    assert.ok(errState.error);
    assert.equal(await readFile(mgr.settingsPath, "utf8"), corruptRaw);
  });

  it("checkFileAccess enforces canonical paths, symlink escapes, prefix collisions, deny/ask rules, and fail-closed errors", async () => {
    const home = await makeTempDir("agy-perms-check-");
    const readSkills = join(home, "Skills");
    const readSibling = join(home, "Skills-other");
    const writeSkills = join(home, "WritableSkills");
    const agentSkills = join(home, ".gemini", "config", "skills");
    const outsideDir = join(home, "Outside");
    await Promise.all([
      mkdir(join(readSkills, "alpha"), { recursive: true }),
      mkdir(readSibling, { recursive: true }),
      mkdir(writeSkills, { recursive: true }),
      mkdir(agentSkills, { recursive: true }),
      mkdir(outsideDir, { recursive: true }),
    ]);

    const realSkillMd = join(readSkills, "alpha", "SKILL.md");
    const siblingFile = join(readSibling, "SKILL.md");
    const outsideSecret = join(outsideDir, "secret.txt");
    await Promise.all([
      writeFile(realSkillMd, "# alpha", "utf8"),
      writeFile(siblingFile, "# sibling", "utf8"),
      writeFile(outsideSecret, "top-secret", "utf8"),
    ]);

    // Symlink in agent dir pointing into authorized source -> allowed read
    const deployedSkillLink = join(agentSkills, "alpha");
    await symlink(join(readSkills, "alpha"), deployedSkillLink);

    // Symlink inside source pointing outside source -> must be rejected
    const escapeLink = join(readSkills, "escape");
    await symlink(outsideDir, escapeLink);

    // Dangling symlink inside source -> must fail closed
    const danglingLink = join(readSkills, "dangling");
    await symlink(join(outsideDir, "does-not-exist"), danglingLink);

    const mgr = createAgyPermissionsManager({ home });
    const sources = [readSkills, writeSkills];
    await mgr.syncSources({
      configuredSources: sources,
      autoMode: "read",
      overrides: { [writeSkills]: "write" },
    });

    // Authorized read (both direct and via deployed symlink)
    assert.deepEqual(await mgr.checkFileAccess(sources, realSkillMd, "read"), {
      allowed: true,
      reason: "allowed",
      matchedSource: readSkills,
    });
    assert.deepEqual(await mgr.checkFileAccess(sources, join(deployedSkillLink, "SKILL.md"), "read"), {
      allowed: true,
      reason: "allowed",
      matchedSource: readSkills,
    });

    // Write rejected in read-only source, allowed in writable source (including new file path)
    assert.equal((await mgr.checkFileAccess(sources, realSkillMd, "write")).reason, "insufficient_mode");
    assert.equal(
      (await mgr.checkFileAccess(sources, join(writeSkills, "brand-new", "SKILL.md"), "write")).allowed,
      true,
    );

    // Prefix collision directory rejected
    assert.deepEqual(await mgr.checkFileAccess(sources, siblingFile, "read"), {
      allowed: false,
      reason: "unconfigured",
    });

    // Symlink escape and dangling symlink rejected
    assert.deepEqual(await mgr.checkFileAccess(sources, join(escapeLink, "secret.txt"), "read"), {
      allowed: false,
      reason: "unconfigured",
    });
    assert.deepEqual(await mgr.checkFileAccess(sources, join(danglingLink, "x.md"), "read"), {
      allowed: false,
      reason: "invalid_path",
    });

    // Invalid paths and parent-traversal escapes rejected
    assert.equal((await mgr.checkFileAccess(sources, "relative/SKILL.md", "read")).reason, "invalid_path");
    assert.equal((await mgr.checkFileAccess(sources, `${readSkills}/../Outside/secret.txt`, "read")).reason, "invalid_path");
    assert.equal((await mgr.checkFileAccess(sources, join(readSkills, "..", "Outside", "secret.txt"), "read")).reason, "unconfigured");
    assert.equal((await mgr.checkFileAccess(sources, `${realSkillMd}\0`, "read")).reason, "invalid_path");

    // Deny/ask precedence on source root or target file
    const parsed = JSON.parse(await readFile(mgr.settingsPath, "utf8")) as {
      permissions: { allow: string[] };
    };
    const canonicalSkillMd = normalizeAgyRulePath(await realpath(realSkillMd));
    await writeFile(
      mgr.settingsPath,
      JSON.stringify({
        permissions: {
          allow: parsed.permissions.allow,
          ask: [`read_file(${canonicalSkillMd})`],
        },
      }),
      "utf8",
    );
    assert.deepEqual(await mgr.checkFileAccess(sources, realSkillMd, "read"), {
      allowed: false,
      reason: "blocked",
    });

    // Corrupt settings fails closed
    await writeFile(mgr.settingsPath, "{ broken", "utf8");
    assert.deepEqual(await mgr.checkFileAccess(sources, join(writeSkills, "a.md"), "read"), {
      allowed: false,
      reason: "settings_error",
    });
  });

  it("extracts file permission requests and identifies antigravity providers safely", () => {
    assert.equal(isAntigravityProvider("antigravity"), true);
    assert.equal(isAntigravityProvider("antigravity/gemini-3"), true);
    assert.equal(isAntigravityProvider("Antigravity"), true);
    assert.equal(isAntigravityProvider("codex"), false);
    assert.equal(isAntigravityProvider("claude"), false);

    // Typed detail wins
    assert.deepEqual(
      extractFilePermissionRequest({
        id: "p1",
        provider: "antigravity",
        name: "anything",
        kind: "tool",
        detail: { type: "read", filePath: "/Users/demo/Skills/a/SKILL.md" },
      }),
      { op: "read", filePath: "/Users/demo/Skills/a/SKILL.md" },
    );
    assert.deepEqual(
      extractFilePermissionRequest(
        {
          id: "p2",
          provider: "antigravity",
          name: "edit_file",
          kind: "tool",
          detail: { type: "edit", filePath: "../Skills/a/SKILL.md" },
        },
        "/Users/demo/project",
      ),
      { op: "write", filePath: "/Users/demo/Skills/a/SKILL.md" },
    );

    // Shell/search details and non-tool kinds ignored
    assert.equal(
      extractFilePermissionRequest({
        id: "p3",
        provider: "antigravity",
        name: "read_file",
        kind: "tool",
        detail: { type: "shell", command: "cat /Users/demo/Skills/a/SKILL.md" },
      }),
      null,
    );
    assert.equal(
      extractFilePermissionRequest({
        id: "p4",
        provider: "antigravity",
        name: "read_file",
        kind: "plan",
        detail: { type: "read", filePath: "/Users/demo/Skills/a/SKILL.md" },
      }),
      null,
    );

    // Fallback tool name & input extraction
    assert.deepEqual(
      extractFilePermissionRequest({
        id: "p5",
        provider: "antigravity",
        name: "view_file",
        kind: "tool",
        input: { AbsolutePath: "/Users/demo/Skills/b/SKILL.md" },
      }),
      { op: "read", filePath: "/Users/demo/Skills/b/SKILL.md" },
    );
    assert.deepEqual(
      extractFilePermissionRequest(
        {
          id: "p6",
          provider: "antigravity",
          name: "replace_file_content",
          kind: "tool",
          input: { TargetFile: "../Skills/b/SKILL.md" },
        },
        "/Users/demo/work",
      ),
      { op: "write", filePath: "/Users/demo/Skills/b/SKILL.md" },
    );

    // Relative path without cwd rejected; conflicting path keys rejected; unknown tools rejected
    assert.equal(
      extractFilePermissionRequest({
        id: "p7",
        provider: "antigravity",
        name: "read_file",
        kind: "tool",
        input: { filePath: "Skills/a/SKILL.md" },
      }),
      null,
    );
    assert.equal(
      extractFilePermissionRequest({
        id: "p8",
        provider: "antigravity",
        name: "read_file",
        kind: "tool",
        input: { filePath: "/Users/demo/a", TargetFile: "/Users/demo/b" },
      }),
      null,
    );
    assert.equal(
      extractFilePermissionRequest({
        id: "p9",
        provider: "antigravity",
        name: "run_command",
        kind: "tool",
        input: { path: "/Users/demo/Skills" },
      }),
      null,
    );
  });
});
