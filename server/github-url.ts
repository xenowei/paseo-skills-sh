import { sanitizeDirName, type GithubSkillTarget } from "../shared/contracts";

/**
 * Parses a pasted GitHub location into `owner/repo` plus the route segments after it.
 *
 * Accepted shapes:
 * - `https://github.com/owner/repo`
 * - `https://github.com/owner/repo/tree/<branch>/<subpath>`
 * - `https://github.com/owner/repo/blob/<branch>/<subpath>/SKILL.md`
 * - `owner/repo` and `owner/repo@<branch>`
 * - `.git` suffixes, trailing slashes, query strings and fragments are ignored.
 *
 * Branch names may contain `/`, so the boundary between branch and subpath cannot be
 * decided here; `resolveGithubSkillTarget` splits it against the repository's real refs.
 */
export interface ParsedGithubLocation {
  source: string;
  /** Segments after the repo, with the route keyword (`tree`/`blob`) removed. */
  routeSegments: string[];
  /** Explicit ref from an `owner/repo@branch` shorthand. */
  pinnedRef?: string;
}

const HOST_RE = /^(?:https?:\/\/)?(?:www\.)?github\.com\//i;
const SHORTHAND_RE = /^([A-Za-z0-9-_.]+)\/([A-Za-z0-9._-]+?)(?:\.git)?(?:@([^\s]+))?$/;

function isGithubSegment(value: string): boolean {
  return Boolean(value) && value !== "." && value !== ".." && /^[A-Za-z0-9._-]+$/.test(value);
}

function cleanSegments(segments: string[]): string[] {
  const cleaned: string[] = [];
  for (const raw of segments) {
    const segment = safeDecode(raw);
    if (!segment) continue;
    if (segment === "." || segment === "..") {
      throw new Error("The GitHub URL must not contain . or .. path segments.");
    }
    cleaned.push(segment);
  }
  return cleaned;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

/**
 * Splits a pasted location into owner/repo and route segments. Throws on anything that is
 * not a GitHub repository location, so the caller can show the reason verbatim.
 */
export function parseGithubLocation(input: string): ParsedGithubLocation {
  const raw = input.trim();
  if (!raw) throw new Error("Paste a GitHub repository or folder URL.");

  if (HOST_RE.test(raw)) {
    // Split the raw path ourselves: `new URL()` silently normalises `..` segments, which would
    // turn a traversal attempt into a valid-looking repository path.
    const withoutScheme = raw
      .replace(/^https?:\/\//i, "")
      .replace(/^www\./i, "")
      .replace(/^github\.com/i, "");
    let pathPart = withoutScheme.split(/[?#]/)[0] ?? "";
    try {
      // Decode only to validate the URL, never to derive segments.
      decodeURI(pathPart);
    } catch {
      throw new Error(`Not a valid URL: ${raw}`);
    }
    if (!pathPart.startsWith("/")) pathPart = `/${pathPart}`;
    const segments = cleanSegments(pathPart.split("/"));
    const [owner, repo, ...rest] = segments;
    if (!owner || !repo || !isGithubSegment(owner) || !isGithubSegment(repo)) {
      throw new Error("The URL must point at a GitHub repository, such as https://github.com/owner/repo.");
    }
    let route = rest;
    const routeKeyword = rest[0]?.toLowerCase();
    if (routeKeyword === "tree" || routeKeyword === "blob") {
      route = rest.slice(1);
    } else if (rest.length > 0 && routeKeyword !== undefined) {
      // e.g. /owner/repo/issues, /owner/repo/commits — not a folder we can read.
      throw new Error(
        `The URL must point at the repository root or a folder inside it (…/tree/<branch>/<path>). Got "/${rest[0]}".`,
      );
    }
    const repoName = repo.replace(/\.git$/i, "");
    if (!isGithubSegment(repoName)) {
      throw new Error(`Invalid repository name: ${repo}`);
    }
    return { source: `${owner}/${repoName}`, routeSegments: route, pinnedRef: undefined };
  }

  if (/^https?:\/\//i.test(raw)) {
    // A URL on another host is a mistake worth naming, not a malformed shorthand.
    throw new Error("Only github.com URLs are supported.");
  }
  const shorthand = SHORTHAND_RE.exec(raw.replace(/^\/+|\/+$/g, ""));
  if (!shorthand) {
    throw new Error(
      "Paste a GitHub URL (https://github.com/owner/repo/tree/branch/path) or an owner/repo shorthand.",
    );
  }
  const [, owner, repo, pinnedRef] = shorthand;
  const repoName = repo.replace(/\.git$/i, "");
  if (!isGithubSegment(owner) || !isGithubSegment(repoName)) {
    throw new Error(`Invalid repository: ${raw}`);
  }
  return {
    source: `${owner}/${repoName}`,
    routeSegments: [],
    pinnedRef: pinnedRef ? safeDecode(pinnedRef) : undefined,
  };
}

export interface RefsLookup {
  branches: string[];
  tags: string[];
}

/**
 * Picks the longest branch or tag that prefixes `segments`. GitHub returns 404 for an
 * unknown branch, so a single-segment route is ambiguous: `tree/feat/skills/x` may be a
 * branch named `feat` plus `skills/x`, or a branch named `feat/skills` plus `x`.
 */
export function splitRefFromSegments(
  segments: string[],
  refs: RefsLookup,
): { ref: string; subpath: string } | null {
  if (segments.length === 0) return null;
  let best: { ref: string; subpath: string } | null = null;
  const candidates = new Set([...refs.branches, ...refs.tags]);
  for (let take = 1; take <= segments.length; take += 1) {
    const candidate = segments.slice(0, take).join("/");
    if (!candidates.has(candidate)) continue;
    const subpath = segments.slice(take).join("/");
    // Prefer the longest ref; a branch wins ties over a tag of the same name.
    if (!best || candidate.length > best.ref.length) {
      best = { ref: candidate, subpath };
    }
  }
  return best;
}

export interface ResolveGithubTargetDeps {
  listRefs(source: string): Promise<RefsLookup>;
  /** Returns the SKILL.md text at a commit and repository-relative path, or null. */
  readFile(source: string, commitSha: string, filePath: string): Promise<string | null>;
  resolveHead(source: string, ref: string): Promise<{ branch: string; commitSha: string }>;
  listSkillPaths(source: string): Promise<string[]>;
  parseName?(markdown: string): { name: string; description: string };
}

/**
 * Turns a pasted GitHub location into a concrete, verifiable skill target: repository,
 * branch, subpath, commit SHA, and the skill's own name. Nothing is written to disk here.
 */
export async function resolveGithubSkillTarget(
  input: string,
  deps: ResolveGithubTargetDeps,
): Promise<{ target: GithubSkillTarget; body: string }> {
  const parsed = parseGithubLocation(input);
  let ref = parsed.pinnedRef;
  let subpath = "";

  if (parsed.routeSegments.length > 0) {
    if (ref) {
      subpath = parsed.routeSegments.join("/");
    } else {
      const refs = await deps.listRefs(parsed.source);
      const split = splitRefFromSegments(parsed.routeSegments, refs);
      if (!split) {
        const joined = parsed.routeSegments.join("/");
        throw new Error(
          `Could not find a branch or tag that this URL starts with in ${parsed.source}. Check that the branch "${joined.split("/")[0]}" exists.`,
        );
      }
      ref = split.ref;
      subpath = split.subpath;
    }
  }

  const head = ref
    ? await deps.resolveHead(parsed.source, ref)
    : await deps.resolveHead(parsed.source, "");
  const branch = head.branch;
  const commitSha = head.commitSha;

  // A URL may point at the skill folder, at its SKILL.md, or anywhere above it.
  let dir = subpath.replace(/^\/+|\/+$/g, "");
  dir = dir.replace(/\/?SKILL\.md$/i, "");

  const candidates = [dir, ""];
  for (const candidate of candidates) {
    const filePath = candidate ? `${candidate}/SKILL.md` : "SKILL.md";
    const markdown = await deps.readFile(parsed.source, commitSha, filePath);
    if (markdown === null) continue;
    const meta = deps.parseName ? deps.parseName(markdown) : { name: "", description: "" };
    const dirName = candidate ? candidate.split("/").pop()! : parsed.source.split("/")[1];
    return {
      target: {
        source: parsed.source,
        branch,
        ref: ref || branch,
        commitSha,
        subpath: candidate || ".",
        dirName: sanitizeDirName(meta.name || dirName),
        name: meta.name || dirName,
        description: meta.description ?? "",
      },
      body: markdown,
    };
  }

  const available = (await deps.listSkillPaths(parsed.source).catch(() => []))
    .map((path) => path.replace(/\/SKILL\.md$/i, ""))
    .filter(Boolean)
    .slice(0, 12);
  const hint = available.length
    ? ` Skills in this repository: ${available.join(", ")}.`
    : "";
  throw new Error(
    `No SKILL.md found at "${dir || "."}" in ${parsed.source} on ${branch}.${hint}`,
  );
}
