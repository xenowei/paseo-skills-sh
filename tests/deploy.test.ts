import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { localizeDeployError, type MessageKey, resolveLang, translator } from "../client/i18n";
import { pullStatus, pullSummary } from "../client/pull";
import { isAntigravityTarget, targetLabel, tildify } from "../client/targets";
import {
  applyDeploy,
  parseSkillDoc,
  pruneBrokenLinks,
  pullGitSources,
  readSourceSkill,
  scanDeploy,
} from "../server/deploy";
import { gitInfo } from "../server/deploy-git";
import { completePath, expandPath } from "../server/path-complete";
import { DEPLOY_ERROR_CODES, type DeployTarget } from "../shared/contracts";

let home: string;

const DEFAULT_TEST_TARGETS: DeployTarget[] = [
  { id: "claude", name: "Claude Code", path: "~/agents/claude" },
  { id: "codex", name: "", path: "~/agents/codex" },
];

async function skill(dir: string, header = "") {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), `${header}# Title\n\nBody text.\n`);
}

before(async () => {
  home = await mkdtemp(join(tmpdir(), "skills-sh-deploy-"));
  await skill(
    join(home, "src/repo-a/alpha"),
    "---\nname: alpha-skill\ndescription: >\n  Folded\n  text\n---\n",
  );
  await skill(join(home, "src/repo-a/beta"));
  await skill(join(home, "src/repo-b/nested/beta"));
  await skill(join(home, "src/.hidden/gamma"));
  await skill(join(home, "src/node_modules/delta"));
  await mkdir(join(home, "agents/claude"), { recursive: true });
});

after(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("deploy frontmatter & paths", () => {
  it("parses quoted, folded, literal, and fallback descriptions", () => {
    assert.equal(
      parseSkillDoc('---\nname: "x"\ndescription: |\n  line one\n  line two\n---\n# H\n').description,
      "line one\nline two",
    );
    const doc = parseSkillDoc("---\nname: demo\ndescription: plain\n  continued\n---\nBody");
    assert.equal(doc.name, "demo");
    assert.equal(doc.description, "plain continued");
    assert.equal(doc.body, "Body");
    assert.equal(parseSkillDoc("# Title\n\n```\ncode\n```\nFirst line\n").description, "First line");
  });

  it("expands ~, tildifies paths, labels targets, and detects Antigravity targets", () => {
    assert.equal(expandPath("~/x/", "/home/u"), "/home/u/x");
    assert.equal(expandPath("~", "/home/u"), "/home/u");
    assert.equal(expandPath("rel/path", "/home/u"), null);

    assert.equal(tildify("/home/u/skills/x", "/home/u"), "~/skills/x");
    assert.equal(tildify("/home/u", "/home/u"), "~");
    assert.equal(tildify("/home/user2/x", "/home/u"), "/home/user2/x");

    const zh = translator("zh-CN");
    assert.equal(targetLabel(zh, { name: "", path: "~/.agents/skills/" }), "通用");
    assert.equal(targetLabel(zh, { name: "", path: "~/.claude/skills" }), "Claude Code");
    assert.equal(targetLabel(zh, { name: "", path: "~/.foo/skills" }), ".foo");
    assert.equal(targetLabel(zh, { name: "Mine", path: "~/.foo/skills" }), "Mine");

    assert.equal(isAntigravityTarget("~/.agents/skills", "/home/u"), true);
    assert.equal(isAntigravityTarget("/home/u/.gemini/config/skills/", "/home/u"), true);
    assert.equal(isAntigravityTarget("~/.claude/skills", "/home/u"), false);
  });
});

describe("deploy scan, symlink apply, and safety", () => {
  const sources = ["~/src"];

  it("discovers skills while skipping hidden and node_modules directories", async () => {
    const result = await scanDeploy(sources, DEFAULT_TEST_TARGETS, home);
    assert.deepEqual(
      result.skills.map((s) => s.name),
      ["alpha-skill", "beta", "beta"],
    );
    assert.equal(result.skills[0].description, "Folded text");
    assert.ok(result.skills.filter((s) => s.dirName === "beta").every((s) => s.duplicate));
    assert.deepEqual(result.sources, [
      { path: "~/src", dir: join(home, "src"), exists: true, count: 3, gitRoot: null, gitBranch: null },
    ]);
    assert.deepEqual(Object.keys(result.skills[0].cells).sort(), ["claude", "codex"]);
    assert.ok(result.skills.every((s) => s.cells.claude.state === "none"));
  });

  it("deploys with a directory symlink and creates missing agent target directories", async () => {
    const alpha = join(home, "src/repo-a/alpha");
    const { results } = await applyDeploy(
      sources,
      DEFAULT_TEST_TARGETS,
      [
        { action: "deploy", skill: alpha, targetId: "claude" },
        { action: "deploy", skill: alpha, targetId: "codex" },
      ],
      home,
    );
    assert.ok(results.every((r) => r.ok), JSON.stringify(results));
    assert.equal(await readlink(join(home, "agents/codex/alpha")), alpha);

    const after = await scanDeploy(sources, DEFAULT_TEST_TARGETS, home);
    const cells = after.skills.find((s) => s.path === alpha)!.cells;
    assert.equal(cells.claude.state, "linked");
    assert.equal(cells.codex.state, "linked");
  });

  it("recognizes existing relative symlinks and flags duplicate conflicts", async () => {
    await symlink("../../src/repo-a/beta", join(home, "agents/claude/beta"));
    const result = await scanDeploy(sources, DEFAULT_TEST_TARGETS, home);
    const [a, b] = result.skills.filter((s) => s.dirName === "beta");
    const owner = [a, b].find((s) => s.path.includes("repo-a"))!;
    assert.equal(owner.cells.claude.state, "linked");
    const other = [a, b].find((s) => s.path.includes("repo-b"))!;
    assert.deepEqual(other.cells.claude, {
      state: "conflict",
      reason: "link",
      target: join(home, "src/repo-a/beta"),
    });
  });

  it("never overwrites an existing directory", async () => {
    await mkdir(join(home, "agents/codex/beta"));
    const beta = join(home, "src/repo-a/beta");
    const { results } = await applyDeploy(
      sources,
      DEFAULT_TEST_TARGETS,
      [{ action: "deploy", skill: beta, targetId: "codex" }],
      home,
    );
    assert.equal(results[0].error, "E_OCCUPIED");
    assert.ok((await lstat(join(home, "agents/codex/beta"))).isDirectory());

    const { results: undo } = await applyDeploy(
      sources,
      DEFAULT_TEST_TARGETS,
      [{ action: "undeploy", skill: beta, targetId: "codex" }],
      home,
    );
    assert.equal(undo[0].ok, false);
    assert.ok((await lstat(join(home, "agents/codex/beta"))).isDirectory());
  });

  it("undeploys only the symlink while keeping the source intact", async () => {
    const alpha = join(home, "src/repo-a/alpha");
    const { results } = await applyDeploy(
      sources,
      DEFAULT_TEST_TARGETS,
      [{ action: "undeploy", skill: alpha, targetId: "codex" }],
      home,
    );
    assert.ok(results[0].ok);
    await assert.rejects(lstat(join(home, "agents/codex/alpha")));
    assert.ok((await lstat(join(alpha, "SKILL.md"))).isFile());
  });

  it("rejects skills outside configured sources and unknown target ids", async () => {
    await skill(join(home, "elsewhere/x"));
    const { results } = await applyDeploy(
      sources,
      DEFAULT_TEST_TARGETS,
      [
        { action: "deploy", skill: join(home, "elsewhere/x"), targetId: "claude" },
        { action: "deploy", skill: join(home, "src/repo-a/alpha"), targetId: "pi" },
      ],
      home,
    );
    assert.deepEqual(
      results.map((r) => r.error),
      ["E_OUTSIDE", "E_TARGET"],
    );
    await assert.rejects(readSourceSkill(sources, join(home, "elsewhere/x"), home));
  });

  it("does not follow symlinks out of a source", async () => {
    await skill(join(home, "outside/escape"));
    await symlink(join(home, "outside"), join(home, "src/linked-dir"));
    await mkdir(join(home, "src/linked-doc"));
    await symlink(join(home, "outside/escape/SKILL.md"), join(home, "src/linked-doc/SKILL.md"));
    const result = await scanDeploy(sources, DEFAULT_TEST_TARGETS, home);
    assert.ok(!result.skills.some((s) => s.path.includes("linked-")));

    const escape = join(home, "src/linked-dir/escape");
    const { results } = await applyDeploy(
      sources,
      DEFAULT_TEST_TARGETS,
      [{ action: "deploy", skill: escape, targetId: "claude" }],
      home,
    );
    assert.equal(results[0].ok, false);
    await assert.rejects(readSourceSkill(sources, escape, home));
    await assert.rejects(readSourceSkill(sources, join(home, "src/linked-doc"), home));
  });

  it("reports broken symlinks and prunes only dangling links inside target dirs", async () => {
    await symlink(join(home, "src/gone"), join(home, "agents/claude/gone"));
    const result = await scanDeploy(sources, DEFAULT_TEST_TARGETS, home);
    assert.deepEqual(result.broken, [
      { targetId: "claude", path: join(home, "agents/claude/gone"), target: join(home, "src/gone") },
    ]);
    const outcome = await pruneBrokenLinks(
      DEFAULT_TEST_TARGETS,
      [
        join(home, "agents/claude/gone"),
        join(home, "agents/claude/alpha"),
        join(home, "src/repo-a/beta"),
      ],
      home,
    );
    assert.equal(outcome.removed, 1);
    assert.deepEqual(
      outcome.errors.map((e) => e.error),
      ["E_NOT_BROKEN", "E_NOT_TARGET_DIR"],
    );
    assert.ok((await lstat(join(home, "agents/claude/alpha"))).isSymbolicLink());
    assert.ok((await lstat(join(home, "src/repo-a/beta"))).isDirectory());
  });

  it("marks a skill whose original lives in the target dir as source", async () => {
    const cfgSources = ["~/src", "~/agents/claude"];
    await skill(join(home, "agents/claude/native"));
    const result = await scanDeploy(cfgSources, DEFAULT_TEST_TARGETS, home);
    const native = result.skills.find((s) => s.dirName === "native")!;
    assert.equal(native.cells.claude.state, "source");
    assert.ok(!result.skills.some((s) => s.path === join(home, "agents/claude/alpha")));
  });

  it("discovers nested sub-skills ordered under their enclosing parent", async () => {
    await skill(join(home, "nest/top"));
    await skill(join(home, "nest/top/child-b"));
    await skill(join(home, "nest/top/group/child-a"));
    await skill(join(home, "nest/top/child-b/grandchild"));
    await skill(join(home, "nest/top/.hidden/ignored"));
    await skill(join(home, "nest/other"));
    const nestSources = ["~/nest"];
    const result = await scanDeploy(nestSources, DEFAULT_TEST_TARGETS, home);
    assert.deepEqual(
      result.skills.map((s) => [s.dirName, s.depth, s.parent && basename(s.parent)]),
      [
        ["other", 0, null],
        ["top", 0, null],
        ["child-a", 1, "top"],
        ["child-b", 1, "top"],
        ["grandchild", 2, "child-b"],
      ],
    );
    assert.equal(result.sources[0].count, 5);

    const child = join(home, "nest/top/child-b");
    const { results } = await applyDeploy(
      nestSources,
      DEFAULT_TEST_TARGETS,
      [{ action: "deploy", skill: child, targetId: "codex" }],
      home,
    );
    assert.ok(results[0].ok, JSON.stringify(results));
    assert.equal(await readlink(join(home, "agents/codex/child-b")), child);

    const states = Object.fromEntries(
      (await scanDeploy(nestSources, DEFAULT_TEST_TARGETS, home)).skills.map((s) => [
        s.dirName,
        s.cells.codex.state,
      ]),
    );
    assert.deepEqual(states, {
      other: "none",
      top: "none",
      "child-a": "none",
      "child-b": "linked",
      grandchild: "none",
    });
  });

  it("reads the SKILL.md body without frontmatter", async () => {
    const doc = await readSourceSkill(sources, join(home, "src/repo-a/alpha"), home);
    assert.equal(doc.body, "# Title\n\nBody text.\n");
  });
});

describe("deploy git sources", () => {
  const sh = (cmd: string, cwd: string) => execSync(cmd, { cwd, stdio: "pipe" }).toString();

  it("detects work trees, ignores home-rooted repos, and fast-forward pulls", async () => {
    const origin = join(home, "git/origin.git");
    const writer = join(home, "git/writer");
    await mkdir(join(home, "git"), { recursive: true });
    sh(`git init -q --bare -b main ${origin}`, home);
    sh(`git clone -q ${origin} ${writer}`, home);
    await skill(join(writer, "skills/first"));
    sh(
      "git add . && git -c user.email=t@t -c user.name=t commit -qm one && git push -q origin HEAD:main",
      writer,
    );
    const clone = join(home, "git/clone");
    sh(`git clone -q ${origin} ${clone}`, home);

    const cfgSources = ["~/git/clone/skills", "~/src"];
    const before = await scanDeploy(cfgSources, DEFAULT_TEST_TARGETS, home);
    assert.equal(before.sources[0].gitBranch, "main");
    assert.equal(before.sources[0].gitRoot, await realpath(clone));
    assert.equal(before.sources[1].gitRoot, null);
    assert.equal(await gitInfo(clone, clone), null);

    await skill(join(writer, "skills/second"));
    sh(
      "git add . && git -c user.email=t@t -c user.name=t commit -qm two && git push -q origin HEAD:main",
      writer,
    );
    const { results } = await pullGitSources(
      cfgSources,
      ["~/git/clone/skills", "~/src", "~/unknown"],
      home,
    );
    assert.deepEqual(
      results.map((r) => [r.ok, r.changed, r.ok ? "" : r.message]),
      [
        [true, true, ""],
        [false, false, "E_NOT_GIT"],
        [false, false, "E_NOT_SOURCE"],
      ],
    );
    const after = await scanDeploy(cfgSources, DEFAULT_TEST_TARGETS, home);
    assert.ok(after.skills.some((s) => s.dirName === "second"));
  });

  it("preserves core.sshCommand and refuses to rebase diverged branches", async () => {
    const origin = join(home, "git/rebase-origin.git");
    const writer = join(home, "git/rebase-writer");
    const clone = join(home, "git/rebase-clone");
    sh(`git init -q --bare -b main ${origin}`, home);
    sh(`git clone -q ${origin} ${writer}`, home);
    await skill(join(writer, "skills/base"));
    sh(
      "git add . && git -c user.email=t@t -c user.name=t commit -qm base && git push -q origin HEAD:main",
      writer,
    );
    sh(`git clone -q ${origin} ${clone}`, home);

    await skill(join(clone, "skills/local-only"));
    sh("git add . && git -c user.email=t@t -c user.name=t commit -qm local", clone);
    sh("git config pull.rebase true", clone);
    const beforeHead = sh("git rev-parse HEAD", clone).trim();
    await skill(join(writer, "skills/remote-only"));
    sh(
      "git add . && git -c user.email=t@t -c user.name=t commit -qm remote && git push -q origin HEAD:main",
      writer,
    );

    const { results } = await pullGitSources(
      ["~/git/rebase-clone/skills"],
      ["~/git/rebase-clone/skills"],
      home,
    );
    assert.equal(results[0].ok, false);
    assert.equal(sh("git rev-parse HEAD", clone).trim(), beforeHead);

    const sshRepo = join(home, "git/ssh-repo");
    const marker = join(home, "git/ssh-marker");
    await mkdir(sshRepo, { recursive: true });
    sh(
      "git init -q -b main && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m init",
      sshRepo,
    );
    sh("git remote add origin git@example.invalid:org/repo.git", sshRepo);
    sh("git config branch.main.remote origin && git config branch.main.merge refs/heads/main", sshRepo);
    sh(`git config core.sshCommand 'sh -c "touch ${marker}; exit 1"'`, sshRepo);
    const sshRes = await pullGitSources(["~/git/ssh-repo"], ["~/git/ssh-repo"], home);
    assert.equal(sshRes.results[0].ok, false);
    assert.ok((await lstat(marker)).isFile());
  });
});

describe("deploy i18n, pull feedback, and path completion", () => {
  it("translates all deploy error codes and pull summaries", () => {
    const en = translator("en");
    const zh = translator("zh-CN");
    for (const code of DEPLOY_ERROR_CODES) {
      assert.notEqual(en(`error.${code}` as MessageKey), `error.${code}`);
      assert.notEqual(zh(`error.${code}` as MessageKey), `error.${code}`);
    }
    assert.equal(resolveLang("system", "zh-CN"), "zh-CN");
    assert.equal(localizeDeployError(zh, new Error("E_OUTSIDE")), "Skill 不在已配置的来源目录中");
    assert.equal(localizeDeployError(zh, "E_CONFIG: bad"), "Skill Lib 配置无效: bad");
    assert.equal(localizeDeployError(zh, "EACCES: denied"), "EACCES: denied");

    const ok = (source: string, changed: boolean) => ({ source, ok: true, changed, message: "" });
    assert.deepEqual(pullSummary(zh, [ok("~/a", true), ok("~/b", false)]), {
      error: false,
      text: "已更新 1 个仓库",
    });
    assert.deepEqual(
      pullSummary(zh, [ok("~/a", true), { source: "~/b", ok: false, changed: false, message: "E_NOT_GIT" }]),
      { error: true, text: "1 个仓库拉取失败。~/b：不是 Git 仓库" },
    );
    assert.equal(pullStatus(zh, true, undefined), "拉取中…");
    assert.equal(pullStatus(zh, false, ok("~/a", true)), "已更新");
  });

  it("completePath includes symlinked directories", async () => {
    const compHome = await mkdtemp(join(tmpdir(), "skills-sh-complete-"));
    try {
      await mkdir(join(compHome, "real-skills"));
      await symlink(join(compHome, "real-skills"), join(compHome, "sym-skills"));
      await writeFile(join(compHome, "file.txt"), "hi");
      const results = await completePath("~/", compHome);
      assert.deepEqual(results, ["~/real-skills", "~/sym-skills"]);
    } finally {
      await rm(compHome, { recursive: true, force: true });
    }
  });
});
