import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  downloadGithubUrl,
  downloadSkill,
  inspectGithubUrl,
  type GitSkillEnv,
  lsRemoteHead,
  parseFrontmatter,
  previewRemoteSkill,
  safeDeleteSkillDir,
  treeShaForSubpath,
} from "../server/git-skills";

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

async function createLocalBareRepo(
  files: Record<string, string>,
  symlinks?: Record<string, string>,
): Promise<{ bare: string; work: string; env: GitSkillEnv }> {
  const root = await makeTempDir("skills-sh-test-repo-");
  const bare = join(root, "origin.git");
  const work = join(root, "work");

  gitSync(["init", "--bare", bare]);
  gitSync(["clone", bare, work]);
  gitSync(["config", "user.email", "test@example.com"], work);
  gitSync(["config", "user.name", "Test User"], work);

  for (const [relPath, content] of Object.entries(files)) {
    const abs = join(work, relPath);
    await mkdir(join(abs, ".."), { recursive: true });
    await writeFile(abs, content, "utf8");
  }
  if (symlinks) {
    for (const [relPath, target] of Object.entries(symlinks)) {
      const abs = join(work, relPath);
      await mkdir(join(abs, ".."), { recursive: true });
      await symlink(target, abs);
    }
  }

  gitSync(["add", "."], work);
  gitSync(["commit", "-m", "initial"], work);
  gitSync(["push", "origin", "HEAD:main"], work);
  gitSync(["symbolic-ref", "HEAD", "refs/heads/main"], bare);

  const env: GitSkillEnv = {
    repoUrlForSource: () => `file://${bare}`,
    fetchRawFile: async () => null,
  };
  return { bare, work, env };
}

afterEach(async () => {
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("parseFrontmatter", () => {
  it("parses quoted, unquoted, and multiline folded/literal YAML fields", () => {
    const md = `---
name: "stitch::react-components"
description: >-
  Convert Stitch designs into
  modular React components.
---

# Body`;
    assert.deepEqual(parseFrontmatter(md), {
      name: "stitch::react-components",
      description: "Convert Stitch designs into modular React components.",
    });
  });

  it("handles missing frontmatter gracefully", () => {
    assert.deepEqual(parseFrontmatter("# Plain markdown"), {
      name: "",
      description: "",
    });
  });

  it("parses plain indented multi-line scalars and inline-start continuations", () => {
    const blockDesc = `---
name: fogg-behavior-model
description:
  Design behavior change using the B=MAP framework.
  Use when designing onboarding flows.
author: tester
---

# Fogg Behavior Model - B = MAP`;
    assert.deepEqual(parseFrontmatter(blockDesc), {
      name: "fogg-behavior-model",
      description:
        "Design behavior change using the B=MAP framework. Use when designing onboarding flows.",
    });

    const inlineCont = `---
name: example-skill
description: First line
  second line
---

Body`;
    assert.deepEqual(parseFrontmatter(inlineCont), {
      name: "example-skill",
      description: "First line second line",
    });
  });
});

describe("git-skills download, preview, symlink preservation, and safety", () => {
  it("downloads a root skill without .git, prevents unintended overwrite, and keeps Skill Hub symlinks alive", async () => {
    const { work, env } = await createLocalBareRepo({
      "SKILL.md": `---\nname: root-skill\ndescription: A root skill\n---\n\nVersion 1`,
      "scripts/run.sh": "#!/bin/sh\necho v1\n",
    });
    const home = await makeTempDir("skills-sh-home-");
    const targetRoot = join(home, "Skills");
    const agentDir = join(home, ".claude", "skills");
    await mkdir(agentDir, { recursive: true });

    const head = await lsRemoteHead("acme/root-skill", undefined, env);
    assert.equal(head.branch, "main");
    assert.match(head.commitSha, /^[0-9a-f]{40}$/);

    const preview = await previewRemoteSkill(
      { source: "acme/root-skill", skillId: "root-skill" },
      env,
    );
    assert.equal(preview.subpath, ".");
    assert.equal(preview.name, "root-skill");
    assert.match(preview.body, /Version 1/);

    const dl1 = await downloadSkill(
      {
        source: "acme/root-skill",
        skillId: "root-skill",
        targetDir: targetRoot,
        overwrite: false,
      },
      home,
      env,
    );
    assert.equal(dl1.status, "downloaded");
    if (dl1.status !== "downloaded") throw new Error("expected downloaded");
    assert.equal(dl1.payload.subpath, ".");
    assert.equal(dl1.payload.commitSha, head.commitSha);

    // No .git inside downloaded folder
    const gitEntry = await lstat(join(dl1.payload.localDir, ".git")).catch(() => null);
    assert.equal(gitEntry, null);
    assert.match(await readFile(join(dl1.payload.localDir, "scripts/run.sh"), "utf8"), /echo v1/);

    // Simulate Skill Hub symlink
    const linkPath = join(agentDir, dl1.payload.dirName);
    await symlink(dl1.payload.localDir, linkPath);

    // Non-overwrite returns exists
    const dlExists = await downloadSkill(
      {
        source: "acme/root-skill",
        skillId: "root-skill",
        targetDir: targetRoot,
        overwrite: false,
      },
      home,
      env,
    );
    assert.equal(dlExists.status, "exists");

    // Push upstream commit v2
    await writeFile(
      join(work, "SKILL.md"),
      `---\nname: root-skill\ndescription: Updated\n---\n\nVersion 2`,
      "utf8",
    );
    gitSync(["add", "."], work);
    gitSync(["commit", "-m", "v2"], work);
    gitSync(["push", "origin", "HEAD:main"], work);

    // Overwrite download
    const dl2 = await downloadSkill(
      {
        source: "acme/root-skill",
        skillId: "root-skill",
        targetDir: targetRoot,
        overwrite: true,
      },
      home,
      env,
    );
    assert.equal(dl2.status, "downloaded");
    if (dl2.status !== "downloaded") throw new Error("expected downloaded");

    // Symlink in agent directory resolves to updated Version 2 content
    const viaSymlink = await readFile(join(linkPath, "SKILL.md"), "utf8");
    assert.match(viaSymlink, /Version 2/);
  });

  it("resolves monorepo subpaths including dot-dirs and namespaced skills, and skips escaping symlinks", async () => {
    const home = await makeTempDir("skills-sh-home-");
    const secretFile = join(home, "secret.txt");
    await writeFile(secretFile, "TOP_SECRET", "utf8");

    const { env } = await createLocalBareRepo(
      {
        "plugins/stitch-build/skills/react-components/SKILL.md": `---\nname: stitch::react-components\ndescription: React components\n---\n\nComponents`,
        ".agents/skills/release-beta/SKILL.md": `---\nname: release-beta\ndescription: Beta release\n---\n\nBeta`,
        "skills/other/SKILL.md": `---\nname: other\ndescription: Other\n---\n\nOther`,
      },
      {
        "plugins/stitch-build/skills/react-components/leak.txt": secretFile,
      },
    );

    const targetRoot = join(home, "Skills");

    const dlStitch = await downloadSkill(
      {
        source: "google-labs-code/stitch-skills",
        skillId: "reactcomponents",
        name: "react:components",
        targetDir: targetRoot,
        overwrite: false,
      },
      home,
      env,
    );
    assert.equal(dlStitch.status, "downloaded");
    if (dlStitch.status !== "downloaded") throw new Error("expected downloaded");
    assert.equal(
      dlStitch.payload.subpath,
      "plugins/stitch-build/skills/react-components",
    );
    assert.equal(dlStitch.payload.dirName, "react-components");

    // Escaping symlink must NOT be copied
    const leaked = await lstat(join(dlStitch.payload.localDir, "leak.txt")).catch(() => null);
    assert.equal(leaked, null);

    // Dot-directory subpath (.agents/skills/release-beta)
    const dlBeta = await downloadSkill(
      {
        source: "getpaseo/paseo",
        skillId: "release-beta",
        targetDir: targetRoot,
        overwrite: false,
      },
      home,
      env,
    );
    assert.equal(dlBeta.status, "downloaded");
    if (dlBeta.status !== "downloaded") throw new Error("expected downloaded");
    assert.equal(dlBeta.payload.subpath, ".agents/skills/release-beta");
    assert.equal(dlBeta.payload.dirName, "release-beta");
    assert.match(await readFile(join(dlBeta.payload.localDir, "SKILL.md"), "utf8"), /Beta/);
  });

  it("refuses unsafe deletion outside targetRoot", async () => {
    const home = await makeTempDir("skills-sh-del-home-");
    const targetRoot = join(home, "Skills");
    const validSkill = join(targetRoot, "demo-skill");
    const outsideDir = join(home, "other");
    await mkdir(validSkill, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    await writeFile(join(validSkill, "SKILL.md"), "---\nname: demo\n---\n", "utf8");

    await assert.rejects(() => safeDeleteSkillDir(targetRoot, targetRoot, home));
    await assert.rejects(() => safeDeleteSkillDir(outsideDir, targetRoot, home));
    await assert.rejects(() => safeDeleteSkillDir(home, targetRoot, home));

    const deleted = await safeDeleteSkillDir(validSkill, targetRoot, home);
    assert.equal(deleted, true);
    const after = await stat(validSkill).catch(() => null);
    assert.equal(after, null);
  });

  it("detects tree SHA stability across unrelated commits in a monorepo", async () => {
    const { bare, work } = await createLocalBareRepo({
      "skills/alpha/SKILL.md": "---\nname: alpha\n---\nAlpha v1",
      "skills/beta/SKILL.md": "---\nname: beta\n---\nBeta v1",
    });
    const clone = await makeTempDir("skills-sh-tree-check-");
    gitSync(["clone", "--depth=1", `file://${bare}`, clone]);
    const alphaTree1 = await treeShaForSubpath(clone, "skills/alpha");
    const betaTree1 = await treeShaForSubpath(clone, "skills/beta");

    await writeFile(join(work, "skills/alpha/SKILL.md"), "---\nname: alpha\n---\nAlpha v2", "utf8");
    gitSync(["add", "."], work);
    gitSync(["commit", "-m", "update alpha only"], work);
    gitSync(["push", "origin", "HEAD:main"], work);

    const clone2 = await makeTempDir("skills-sh-tree-check2-");
    gitSync(["clone", "--depth=1", `file://${bare}`, clone2]);
    const alphaTree2 = await treeShaForSubpath(clone2, "skills/alpha");
    const betaTree2 = await treeShaForSubpath(clone2, "skills/beta");

    assert.notEqual(alphaTree2, alphaTree1);
    assert.equal(betaTree2, betaTree1);
  });

  it("explains that a repository without SKILL.md has likely moved its skills", async () => {
    const { env } = await createLocalBareRepo({
      "README.md": "# Config only\n",
      "opencode.json": "{}\n",
    });

    await assert.rejects(
      () => previewRemoteSkill({ source: "flpbalada/my-opencode-config", skillId: "fogg-behavior-model" }, env),
      (error: Error) => {
        assert.match(error.message, /has no SKILL\.md on its default branch/);
        assert.match(error.message, /flpbalada\/my-opencode-config/);
        assert.match(error.message, /fogg-behavior-model/);
        assert.match(error.message, /another source/);
        return true;
      },
    );
  });

  it("lists the available skills when the requested skill is missing", async () => {
    const { env } = await createLocalBareRepo({
      "skills/alpha/SKILL.md": "---\nname: alpha\n---\nAlpha",
      "skills/beta/SKILL.md": "---\nname: beta\n---\nBeta",
    });

    await assert.rejects(
      () => previewRemoteSkill({ source: "flpbalada/fb-skills", skillId: "fogg-behavior-model" }, env),
      (error: Error) => {
        assert.match(error.message, /Could not locate skill "fogg-behavior-model"/);
        assert.match(error.message, /Available skills: alpha, beta\./);
        return true;
      },
    );
  });
});

describe("downloadGithubUrl", () => {
  it("installs the previewed folder and records its commit after the branch moves", async () => {
    const subpath = "skills/example[1]";
    const oldBody = "---\nname: Example\n---\nOriginal preview\n";
    const { work, env } = await createLocalBareRepo({
      [subpath + "/SKILL.md"]: oldBody,
      "SKILL.md": "Different skill at the repository root",
    });
    env.fetchRawFile = async (_source, sha, path) => gitSync(["show", sha + ":" + path], work);
    const { target } = await inspectGithubUrl("https://github.com/example/repo/tree/main/" + subpath, env);
    const oldTree = gitSync(["rev-parse", "HEAD:" + subpath], work);

    gitSync(["rm", "-r", "--", subpath], work);
    gitSync(["commit", "-m", "Remove the previewed skill"], work);
    gitSync(["push", "origin", "HEAD:main"], work);

    const targetDir = await makeTempDir("skills-sh-url-install-");
    const result = await downloadGithubUrl({ target, targetDir, overwrite: false }, targetDir, env);
    assert.equal(result.status, "downloaded");
    assert.equal(result.payload.subpath, subpath);
    assert.equal(result.payload.commitSha, target.commitSha);
    assert.equal(result.payload.treeSha, oldTree);
    assert.equal(await readFile(join(result.payload.localDir, "SKILL.md"), "utf8"), oldBody);
  });

  it("requires another preview when the old commit is missing and preserves the destination", async () => {
    const { work, env } = await createLocalBareRepo({ "SKILL.md": "Current remote skill" });
    env.fetchRawFile = async (_source, sha, path) => gitSync(["show", sha + ":" + path], work);
    const { target } = await inspectGithubUrl("example/repo", env);
    const targetDir = await makeTempDir("skills-sh-url-install-");
    const localDir = join(targetDir, target.dirName);
    await mkdir(localDir);
    await writeFile(join(localDir, "SKILL.md"), "Existing local skill");
    const missingTarget = { ...target, commitSha: "1".repeat(40) };

    const result = await downloadGithubUrl(
      { target: missingTarget, targetDir, overwrite: true }, targetDir, env,
    );
    assert.deepEqual(result, { status: "preview_unavailable" });
    assert.equal(await readFile(join(localDir, "SKILL.md"), "utf8"), "Existing local skill");
  });
});
