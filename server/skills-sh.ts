import { isValidGithubSource, type SearchSkill } from "../shared/contracts";

const SKILLS_SH_BASE = "https://skills.sh";
const REQUEST_TIMEOUT_MS = 10_000;

export type BrowseKind = "trending" | "all-time";

export interface SearchSkillsResponse {
  query: string;
  mode: "search" | BrowseKind;
  skills: SearchSkill[];
  durationMs?: number;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

function normalizeSearchItems(rawSkills: unknown, limit: number): SearchSkill[] {
  if (!Array.isArray(rawSkills)) return [];
  const results: SearchSkill[] = [];
  const seen = new Set<string>();
  for (const raw of rawSkills) {
    if (!raw || typeof raw !== "object") continue;
    const rec = raw as Record<string, unknown>;
    const source = typeof rec.source === "string" ? rec.source.trim() : "";
    const skillId = typeof rec.skillId === "string" ? rec.skillId.trim() : "";
    const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : skillId;
    if (!source || !skillId || !isValidGithubSource(source)) continue;
    const id =
      typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `${source}/${skillId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const installsNum = Number(rec.installs ?? 0);
    const installs = Number.isFinite(installsNum) && installsNum > 0 ? Math.round(installsNum) : 0;
    results.push({
      id,
      source,
      skillId,
      name,
      installs,
      origin: "skills-sh",
    });
    if (results.length >= limit) break;
  }
  return results;
}

/**
 * Searches `skills.sh` using its public search API (`query.length >= 2`), or fetches the
 * public Trending / All-Time lists when the query is empty/short.
 */
export async function searchSkills(
  options: {
    query: string;
    limit?: number;
    browse?: BrowseKind;
  },
  fetchImpl: FetchLike = fetch,
): Promise<SearchSkillsResponse> {
  const query = options.query.trim();
  const limit = Math.min(100, Math.max(1, options.limit ?? 30));
  const browse: BrowseKind = options.browse === "all-time" ? "all-time" : "trending";

  const headers = {
    Accept: "application/json",
    "User-Agent": "paseo-skills-sh-plugin",
  };

  async function fetchJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        headers,
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`skills.sh request failed (${response.status})`);
      }
      return response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  if (query.length >= 2) {
    const url = `${SKILLS_SH_BASE}/api/search?q=${encodeURIComponent(query)}&limit=${limit}`;
    const data = (await fetchJson(url)) as {
      skills?: unknown;
      duration_ms?: unknown;
    };
    const durationMs =
      typeof data.duration_ms === "number" && Number.isFinite(data.duration_ms)
        ? data.duration_ms
        : undefined;
    return {
      query,
      mode: "search",
      skills: normalizeSearchItems(data.skills, limit),
      durationMs,
    };
  }

  const url = `${SKILLS_SH_BASE}/api/skills/${browse}/0`;
  const data = (await fetchJson(url)) as { skills?: unknown };
  return {
    query,
    mode: browse,
    skills: normalizeSearchItems(data.skills, limit),
  };
}
