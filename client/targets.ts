// Portions adapted from paseo-skill-hub (https://github.com/LucasLan666666/paseo-skill-hub).
// Copyright (c) 2026 Lan Yuzhou — MIT License (see THIRD_PARTY_NOTICES.md).

import { knownDeployDir } from "../shared/contracts";
import type { Translate } from "./i18n";

/** Shows paths under the daemon user's home directory as `~/…`. */
export function tildify(path: string, home: string): string {
  if (!home || !path) return path;
  const normHome = home.replace(/[\\/]+$/, "");
  if (path === normHome) return "~";
  if (path.startsWith(`${normHome}/`) || path.startsWith(`${normHome}\\`)) {
    return `~/${path.slice(normHome.length + 1).replace(/\\/g, "/")}`;
  }
  return path;
}

/** Display name: the user's name, else the known directory's label, else the path's last folder. */
export function targetLabel(t: Translate, target: { name: string; path: string }): string {
  if (target.name.trim()) return target.name.trim();
  const known = knownDeployDir(target.path);
  if (known) return known.name || t("target.shared");
  const parts = target.path.split(/[\\/]/).filter(Boolean);
  const last = parts[parts.length - 1] ?? target.path;
  return last === "skills" && parts.length > 1 ? parts[parts.length - 2] : last;
}

/** Agents known to read this directory, or null for custom directories. */
export function targetReaders(path: string): string | null {
  return knownDeployDir(path)?.readers ?? null;
}

/** Returns true when a deploy target path is one of the directories Antigravity reads. */
export function isAntigravityTarget(path: string, home: string): boolean {
  const trimmed = path.trim().replace(/[\\/]+$/, "");
  const known =
    knownDeployDir(trimmed) ?? (home ? knownDeployDir(tildify(trimmed, home)) : undefined);
  return Boolean(known?.readers.includes("Antigravity"));
}
