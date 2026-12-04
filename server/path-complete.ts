import type { Dirent } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve, sep, win32 } from "node:path";

const APP_DIR_SKILL_HUB = "paseo-skill-hub";
const CONFIG_FILE = "config.json";
const MAX_COMPLETIONS = 30;

/**
 * Expands a leading `~` or `~/` to the user's home directory and resolves absolute paths.
 * Returns null for empty or non-absolute paths.
 */
export function expandPath(input: string, home: string): string | null {
  const value = input.trim();
  if (!value) return null;
  const expanded =
    value === "~" ? home : /^~[\\/]/.test(value) ? join(home, value.slice(2)) : value;
  return isAbsolute(expanded) ? resolve(expanded) : null;
}

/**
 * Formats an absolute path under `home` as `~/...` for display.
 */
export function displayHomePath(filePath: string, home: string): string {
  if (!home) return filePath;
  const normalizedHome = resolve(home);
  const normalizedFile = resolve(filePath);
  if (normalizedFile === normalizedHome) return "~";
  const prefix = normalizedHome.endsWith(sep) ? normalizedHome : normalizedHome + sep;
  if (normalizedFile.startsWith(prefix)) {
    return `~/${normalizedFile.slice(prefix.length).replace(/\\/g, "/")}`;
  }
  return filePath;
}

/**
 * Resolves the host-local app config root directory (`~/.config`, `$XDG_CONFIG_HOME`, or `%APPDATA%`).
 */
export function resolveUserConfigRoot(
  home: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): string {
  if (platform === "win32") {
    const appData = env.APPDATA?.trim();
    if (appData && win32.isAbsolute(appData)) {
      return appData;
    }
    return win32.join(home, ".config");
  }
  const xdg = env.XDG_CONFIG_HOME?.trim();
  if (xdg && isAbsolute(xdg)) {
    return xdg;
  }
  return join(home, ".config");
}

/**
 * Reads configured source directories from the Skill Hub plugin's persistent config file
 * (`~/.config/paseo-skill-hub/config.json`) in read-only mode. Returns `[]` if missing or invalid.
 */
export async function readSkillHubSources(
  home: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[]> {
  const configFile = join(resolveUserConfigRoot(home, platform, env), APP_DIR_SKILL_HUB, CONFIG_FILE);
  try {
    const raw = await readFile(configFile, "utf8");
    const parsed = JSON.parse(raw) as { values?: { sources?: unknown } };
    const sources = parsed?.values?.sources;
    if (!Array.isArray(sources)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of sources) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
    }
    return result;
  } catch {
    return [];
  }
}

/**
 * Returns directory completions for a partially typed path on the daemon host.
 */
export async function completePath(input: string, home: string): Promise<string[]> {
  const trimmed = input.trim();
  const tilde = trimmed === "~" || /^~[\\/]/.test(trimmed);
  const expanded = expandPath(trimmed, home);
  if (!expanded) return [];

  const endsWithSep = /[\\/]$/.test(trimmed) || trimmed === "~";
  const parent = endsWithSep ? expanded : dirname(expanded);
  const prefix = endsWithSep ? "" : basename(expanded).toLowerCase();

  let entries: Dirent[];
  try {
    entries = await readdir(parent, { withFileTypes: true });
  } catch {
    return [];
  }

  const dirs = entries
    .filter((entry) => {
      if (!entry.isDirectory()) return false;
      if (entry.name.startsWith(".") && !prefix.startsWith(".")) return false;
      return entry.name.toLowerCase().startsWith(prefix);
    })
    .map((entry) => join(parent, entry.name))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_COMPLETIONS);

  return tilde ? dirs.map((dir) => displayHomePath(dir, home)) : dirs;
}
