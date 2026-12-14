const FRONTMATTER_BLOCK_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const EMPTY_FRONTMATTER_RE = /^---[ \t]*\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
const YAML_KEY_RE = /^[A-Za-z0-9_-]+[ \t]*:/;

function looksLikeYamlFrontmatter(block: string): boolean {
  let hasKey = false;
  for (const line of block.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (YAML_KEY_RE.test(line)) {
      hasKey = true;
      continue;
    }
    if (/^[ \t]+\S/.test(line) || /^-[ \t]+/.test(trimmed) || trimmed === "-") {
      continue;
    }
    return false;
  }
  return hasKey;
}

/**
 * Removes leading YAML frontmatter (`--- ... ---` or `--- ... ...`) before rendering Markdown
 * so metadata keys do not render as setext headings. Keeps the original text when the file has
 * no frontmatter, starts with a horizontal rule followed by non-YAML prose, or has no body.
 */
export function stripFrontmatter(markdown: string): string {
  const cleaned = markdown.replace(/^\uFEFF/, "");

  const emptyMatch = EMPTY_FRONTMATTER_RE.exec(cleaned);
  if (emptyMatch) {
    const body = cleaned.slice(emptyMatch[0].length).replace(/^(?:[ \t]*\r?\n)+/, "");
    return body || cleaned;
  }

  const match = FRONTMATTER_BLOCK_RE.exec(cleaned);
  if (!match || !looksLikeYamlFrontmatter(match[1])) {
    return cleaned;
  }

  const body = cleaned.slice(match[0].length).replace(/^(?:[ \t]*\r?\n)+/, "");
  return body || cleaned;
}
