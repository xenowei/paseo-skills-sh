import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseGithubLocation,
  resolveGithubSkillTarget,
  splitRefFromSegments,
  type ResolveGithubTargetDeps,
} from "../server/github-url";

describe("parseGithubLocation", () => {
  it("parses repository roots in the forms people paste", () => {
    for (const input of [
      "https://github.com/flpbalada/my-opencode-config",
      "https://github.com/flpbalada/my-opencode-config.git",
      "http://www.github.com/flpbalada/my-opencode-config/",
      "github.com/flpbalada/my-opencode-config",
      "flpbalada/my-opencode-config",
    ]) {
      assert.deepEqual(parseGithubLocation(input), {
        source: "flpbalada/my-opencode-config",
        routeSegments: [],
        pinnedRef: undefined,
      }, input);
    }
  });

  it("keeps tree and blob route segments without their keyword", () => {
    assert.deepEqual(
      parseGithubLocation(
        "https://github.com/flpbalada/my-opencode-config/tree/feat/skill-frontend-accessibility/skills/fogg-behavior-model",
      ),
      {
        source: "flpbalada/my-opencode-config",
        routeSegments: ["feat", "skill-frontend-accessibility", "skills", "fogg-behavior-model"],
        pinnedRef: undefined,
      },
    );
    assert.deepEqual(
      parseGithubLocation("https://github.com/o/r/blob/main/skills/x/SKILL.md?plain=1#L3"),
      { source: "o/r", routeSegments: ["main", "skills", "x", "SKILL.md"], pinnedRef: undefined },
    );
  });

  it("decodes percent-encoded segments", () => {
    assert.deepEqual(parseGithubLocation("https://github.com/o/r/tree/main/skills/a%20b"), {
      source: "o/r",
      routeSegments: ["main", "skills", "a b"],
      pinnedRef: undefined,
    });
  });

  it("supports owner/repo@ref shorthand", () => {
    assert.deepEqual(parseGithubLocation("o/r@dev"), {
      source: "o/r",
      routeSegments: [],
      pinnedRef: "dev",
    });
  });

  it("rejects non-repository GitHub URLs and path traversal", () => {
    assert.throws(() => parseGithubLocation("https://github.com/o/r/issues"), /repository root or a folder/);
    assert.throws(() => parseGithubLocation("https://github.com/o"), /must point at a GitHub repository/);
    assert.throws(() => parseGithubLocation("https://gitlab.com/o/r"), /Only github\.com URLs are supported/);
    assert.throws(() => parseGithubLocation("https://github.com/o/r/tree/main/skills/../.."), /\.\. path segments/);
    assert.throws(() => parseGithubLocation("https://github.com/o/r/tree/main/../../etc"), /\.\. path segments/);
    assert.throws(() => parseGithubLocation(""), /Paste a GitHub/);
  });
});

describe("splitRefFromSegments", () => {
  const refs = {
    branches: ["main", "feat/skill-frontend-accessibility", "feat"],
    tags: ["v1.0.0"],
  };

  it("picks the longest ref so branches containing slashes win", () => {
    assert.deepEqual(
      splitRefFromSegments(
        ["feat", "skill-frontend-accessibility", "skills", "fogg-behavior-model"],
        refs,
      ),
      { ref: "feat/skill-frontend-accessibility", subpath: "skills/fogg-behavior-model" },
    );
    assert.deepEqual(splitRefFromSegments(["main", "skills", "x"], refs), {
      ref: "main",
      subpath: "skills/x",
    });
    assert.deepEqual(splitRefFromSegments(["v1.0.0", "SKILL.md"], refs), {
      ref: "v1.0.0",
      subpath: "SKILL.md",
    });
  });

  it("returns null when no segment prefix is a real ref", () => {
    assert.equal(splitRefFromSegments(["nope", "skills"], refs), null);
    assert.equal(splitRefFromSegments([], refs), null);
  });
});

function makeDeps(overrides: Partial<ResolveGithubTargetDeps> = {}): ResolveGithubTargetDeps {
  const files: Record<string, string> = {
    "skills/fogg-behavior-model/SKILL.md": "---\nname: fogg-behavior-model\ndescription: B=MAP\n---\nBody",
    "skills/other/SKILL.md": "---\nname: other\n---\nOther",
  };
  return {
    listRefs: async () => ({
      branches: ["main", "feat/skill-frontend-accessibility"],
      tags: [],
    }),
    readFile: async (_source, _sha, path) => files[path] ?? null,
    resolveHead: async (_source, ref) => ({
      branch: ref || "main",
      commitSha: "a".repeat(40),
    }),
    listSkillPaths: async () => Object.keys(files),
    parseName: () => ({ name: "", description: "" }),
    ...overrides,
  };
}

describe("resolveGithubSkillTarget", () => {
  it("resolves a slashed branch URL to the exact subpath and commit", async () => {
    const { target, body } = await resolveGithubSkillTarget(
      "https://github.com/flpbalada/my-opencode-config/tree/feat/skill-frontend-accessibility/skills/fogg-behavior-model",
      makeDeps(),
    );
    assert.equal(target.source, "flpbalada/my-opencode-config");
    assert.equal(target.branch, "feat/skill-frontend-accessibility");
    assert.equal(target.subpath, "skills/fogg-behavior-model");
    assert.equal(target.commitSha, "a".repeat(40));
    assert.equal(target.name, "fogg-behavior-model");
    assert.match(body, /B=MAP/);
  });

  it("accepts a URL pointing directly at SKILL.md", async () => {
    const { target } = await resolveGithubSkillTarget(
      "https://github.com/o/r/blob/main/skills/fogg-behavior-model/SKILL.md",
      makeDeps(),
    );
    assert.equal(target.subpath, "skills/fogg-behavior-model");
  });

  it("falls back to the repository root for a bare repository URL", async () => {
    const deps = makeDeps({
      readFile: async (_s, _c, path) => (path === "SKILL.md" ? "---\nname: root\n---\nR" : null),
      parseName: (md) => {
        const m = /^---\nname: (.+)$/m.exec(md);
        return { name: m?.[1] ?? "", description: "" };
      },
    });
    const { target } = await resolveGithubSkillTarget("https://github.com/o/r", deps);
    assert.equal(target.subpath, ".");
    assert.equal(target.name, "root");
  });

  it("lists real skills when the path has no SKILL.md", async () => {
    await assert.rejects(
      () =>
        resolveGithubSkillTarget(
          "https://github.com/o/r/tree/main/skills/missing",
          makeDeps(),
        ),
      (error: Error) => {
        assert.match(error.message, /No SKILL\.md found at "skills\/missing"/);
        assert.match(error.message, /skills\/fogg-behavior-model/);
        return true;
      },
    );
  });

  it("explains an unknown branch instead of a bare 404", async () => {
    await assert.rejects(
      () => resolveGithubSkillTarget("https://github.com/o/r/tree/nope/skills/x", makeDeps()),
      /Could not find a branch or tag/,
    );
  });
});
