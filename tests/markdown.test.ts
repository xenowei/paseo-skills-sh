import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stripFrontmatter } from "../client/markdown";

describe("stripFrontmatter", () => {
  it("strips YAML frontmatter including plain multi-line description and BOM", () => {
    const md = `\uFEFF---
name: fogg-behavior-model
description:
  Design behavior change using the B=MAP framework.
  Use when designing onboarding flows.
---

# Fogg Behavior Model - B = MAP

Body text.`;

    assert.equal(stripFrontmatter(md), "# Fogg Behavior Model - B = MAP\n\nBody text.");
  });

  it("preserves markdown without leading frontmatter and keeps mid-document rules", () => {
    const md = `# Title

Paragraph one.

---

Paragraph two.`;

    assert.equal(stripFrontmatter(md), md);
  });

  it("does not strip documents starting with a horizontal rule and prose before another rule", () => {
    const md = `---
This is an opening thematic break followed by regular prose.
Not YAML metadata.
---

# Heading`;

    assert.equal(stripFrontmatter(md), md);
  });

  it("preserves frontmatter-only input so the preview is never blank", () => {
    const md = `---
name: only-meta
description: Just metadata
---`;

    assert.equal(stripFrontmatter(md), md);
  });
});
