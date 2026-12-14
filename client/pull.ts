// Portions adapted from paseo-skill-hub (https://github.com/LucasLan666666/paseo-skill-hub).
// Copyright (c) 2026 Lan Yuzhou — MIT License (see THIRD_PARTY_NOTICES.md).

import { localizeDeployError, type Translate } from "./i18n";

export interface PullResult {
  source: string;
  ok: boolean;
  changed: boolean;
  message: string;
}

/** One toast for a "pull all": how many repositories changed, or the first failure. */
export function pullSummary(t: Translate, results: readonly PullResult[]) {
  const failed = results.filter((result) => !result.ok);
  if (failed.length > 0) {
    return {
      error: true,
      text: t("pull.someFailed", {
        failed: failed.length,
        source: failed[0].source,
        error: localizeDeployError(t, failed[0].message),
      }),
    };
  }
  const changed = results.filter((result) => result.changed).length;
  return {
    error: false,
    text: changed > 0 ? t("pull.updated", { count: changed }) : t("pull.upToDate"),
  };
}

/** Short status for a source row: pulling, updated, up to date, or null. */
export function pullStatus(
  t: Translate,
  pulling: boolean,
  result: PullResult | undefined,
): string | null {
  if (pulling) return t("pull.pending");
  if (!result?.ok) return null;
  return result.changed ? t("pull.rowUpdated") : t("pull.rowUpToDate");
}
