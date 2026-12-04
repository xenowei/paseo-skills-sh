import { isValidGithubSource, type SearchSkill } from "../shared/contracts";

const SKILLSMP_BASE = "https://skillsmp.com";
const REQUEST_TIMEOUT_MS = 12_000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface SkillsMpSearchOptions {
  query: string;
  limit?: number;
  /** Optional account key; raises the daily quota from 50 anonymous calls to the plan limit. */
  apiKey?: string;
  fetchImpl?: FetchLike;
}

export class SkillsMpQuotaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SkillsMpQuotaError";
  }
}

interface RawSkillsMpSkill {
  id?: unknown;
  name?: unknown;
  author?: unknown;
  description?: unknown;
  githubUrl?: unknown;
  stars?: unknown;
  updatedAt?: unknown;
}

/**
 * Turns `https://github.com/owner/repo/tree/branch/path` into a `SearchSkill`.
 *
 * SkillsMP indexes repository folders, so the tree URL carries the subpath its own id does
 * not expose. Repository URLs without `/tree/` are skipped: without a subpath we would have
 * to guess among every skill in the repository.
 */
export function parseSkillsMpSkill(raw: RawSkillsMpSkill): SearchSkill | null {
  const githubUrl = typeof raw.githubUrl === "string" ? raw.githubUrl.trim() : "";
  const match =
    /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/tree\/([^/\s]+)(?:\/(.+?))?\/?(?:[?#].*)?$/.exec(
      githubUrl,
    );
  if (!match) return null;
  const [, owner, repo, , path] = match;
  const source = `${owner}/${repo}`;
  if (!isValidGithubSource(source)) return null;

  const subpath = (path ?? "").replace(/\/?SKILL\.md$/i, "").replace(/^\/+|\/+$/g, "");
  const name =
    (typeof raw.name === "string" && raw.name.trim()) ||
    subpath.split("/").filter(Boolean).pop() ||
    repo;
  const skillId =
    (typeof raw.id === "string" && raw.id.trim()) ||
    `${source}/${subpath || name}`.replace(/[^A-Za-z0-9._/-]/g, "-");
  const starsRaw = Number(raw.stars ?? 0);
  const stars = Number.isFinite(starsRaw) && starsRaw > 0 ? Math.round(starsRaw) : 0;

  return {
    id: `skillsmp:${skillId}`,
    source,
    skillId: subpath || name,
    name,
    installs: 0,
    origin: "skillsmp",
    stars,
    subpath: subpath || undefined,
  };
}

/**
 * Searches SkillsMP's documented REST endpoint.
 *
 * The site protects pages with a Cloudflare challenge, so a non-JSON body is treated as a
 * failure rather than parsed. Anonymous use is limited to 50 searches per day.
 */
export async function searchSkillsMp(
  options: SkillsMpSearchOptions,
): Promise<{ skills: SearchSkill[]; durationMs?: number }> {
  const query = options.query.trim();
  if (query.length < 2) return { skills: [] };
  return requestSkillsMp({ q: query, limit: options.limit }, options);
}

async function requestSkillsMp(
  params: { q?: string; creator?: string; limit?: number },
  options: { apiKey?: string; fetchImpl?: FetchLike },
): Promise<{ skills: SearchSkill[]; durationMs?: number }> {
  const limit = Math.min(50, Math.max(1, params.limit ?? 30));
  const fetchImpl = options.fetchImpl ?? fetch;

  const search = new URLSearchParams({ limit: String(limit) });
  if (params.q) search.set("q", params.q);
  if (params.creator) search.set("creator", params.creator);
  const url = `${SKILLSMP_BASE}/api/v1/skills/search?${search.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "paseo-skill-library-plugin",
    };
    if (options.apiKey?.trim()) {
      headers.Authorization = `Bearer ${options.apiKey.trim()}`;
    }
    response = await fetchImpl(url, { headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 429) {
    throw new SkillsMpQuotaError(
      "SkillsMP quota exhausted. Anonymous use allows 50 searches per day; add an API key in Settings to raise the limit.",
    );
  }
  if (!response.ok) {
    throw new Error(`SkillsMP request failed (${response.status}).`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("json")) {
    throw new Error(
      "SkillsMP answered with a bot challenge instead of data. Try again later or add an API key in Settings.",
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("SkillsMP returned a response that is not valid JSON.");
  }

  const data = (payload as { data?: { skills?: unknown } } | null)?.data;
  const list = Array.isArray(data?.skills) ? data.skills : [];
  const seen = new Set<string>();
  const skills: SearchSkill[] = [];
  for (const item of list) {
    const parsed = parseSkillsMpSkill((item ?? {}) as RawSkillsMpSkill);
    if (!parsed) continue;
    const key = `${parsed.source}\n${parsed.skillId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    skills.push(parsed);
  }
  return { skills };
}
