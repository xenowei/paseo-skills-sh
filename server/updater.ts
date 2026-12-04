import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  effectiveAutoUpdate,
  type InstalledSkill,
  type PluginSnapshot,
} from "../shared/contracts";
import {
  cloneBloblessNoCheckout,
  type GitSkillEnv,
  lsRemoteHead,
  treeShaForSubpath,
  updateSkillFromClone,
} from "./git-skills";
import type { PluginStore } from "./store";

const DEFAULT_INITIAL_DELAY_MS = 15_000;

export interface UpdateNotificationInput {
  title: string;
  body: string;
  key: string;
  open: {
    type: "screen";
    screenId: string;
    params?: Record<string, string>;
  };
  data: Record<string, string>;
}

export interface CheckRunResult {
  checked: number;
  updatesAvailable: number;
  autoUpdated: number;
  errors: number;
  snapshot: PluginSnapshot;
}

export interface ApplyUpdatesResult {
  updated: string[];
  failed: { id: string; error: string }[];
  snapshot: PluginSnapshot;
}

export interface UpdateScheduler {
  start(): void;
  stop(): void;
  syncSchedule(intervalMinutes: number): void;
  checkNow(options?: {
    skillIds?: string[];
    autoPull?: boolean;
    isScheduled?: boolean;
  }): Promise<CheckRunResult>;
  applyUpdates(skillIds: string[]): Promise<ApplyUpdatesResult>;
}

export interface CreateUpdateSchedulerOptions {
  store: PluginStore;
  home: string;
  gitEnv?: GitSkillEnv;
  sendNotification?: (input: UpdateNotificationInput) => Promise<void>;
  initialDelayMs?: number;
}

async function skillExistsOnDisk(localDir: string): Promise<boolean> {
  try {
    const s = await stat(join(localDir, "SKILL.md"));
    return s.isFile();
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Coordinates periodic and manual upstream update checks (grouping by `source` + `branch`
 * so each upstream repo is cloned at most once per cycle) and optional auto-pull + notifications.
 */
export function createUpdateScheduler(options: CreateUpdateSchedulerOptions): UpdateScheduler {
  const { store, home, gitEnv, sendNotification } = options;
  const initialDelayMs = options.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS;

  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let initialTimer: ReturnType<typeof setTimeout> | null = null;
  let currentIntervalMinutes = 0;

  let lockQueue: Promise<unknown> = Promise.resolve();
  let activeFullCheck: Promise<CheckRunResult> | null = null;

  function withLock<T>(work: () => Promise<T>): Promise<T> {
    const pending = lockQueue.then(work);
    lockQueue = pending.catch(() => undefined);
    return pending;
  }

  function clearTimers() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (initialTimer) {
      clearTimeout(initialTimer);
      initialTimer = null;
    }
  }

  function scheduleNext(intervalMinutes: number) {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    currentIntervalMinutes = intervalMinutes;
    if (stopped || intervalMinutes <= 0) {
      void store.setCheckerStatus({ nextRunAt: null });
      return;
    }
    const delayMs = intervalMinutes * 60_000;
    const nextRunAt = new Date(Date.now() + delayMs).toISOString();
    void store.setCheckerStatus({ nextRunAt });
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      void checkNow({ isScheduled: true }).finally(() => {
        if (!stopped && currentIntervalMinutes > 0) {
          scheduleNext(currentIntervalMinutes);
        }
      });
    }, delayMs);
    timer.unref?.();
  }

  async function runCheckInternal(opts?: {
    skillIds?: string[];
    autoPull?: boolean;
    isScheduled?: boolean;
  }): Promise<CheckRunResult> {
    if (stopped) {
      return {
        checked: 0,
        updatesAvailable: 0,
        autoUpdated: 0,
        errors: 0,
        snapshot: await store.readSnapshot(),
      };
    }

    await store.setCheckerStatus({ checking: true, lastError: null });
    const now = new Date().toISOString();

    try {
      const [{ config }, installed] = await Promise.all([
        store.readConfigState(),
        store.reconcileDiskStatus(),
      ]);

      const targetIds = opts?.skillIds ? new Set(opts.skillIds) : null;
      const targets = targetIds
        ? installed.filter((skill) => targetIds.has(skill.id))
        : installed;

      if (targets.length === 0) {
        const lastSummary = { checked: 0, updatesAvailable: 0, autoUpdated: 0, errors: 0 };
        await store.setCheckerStatus({
          checking: false,
          lastRunAt: now,
          lastError: null,
          lastSummary,
        });
        return { ...lastSummary, snapshot: await store.readSnapshot() };
      }

      const diskExists = new Map<string, boolean>();
      await Promise.all(
        targets.map(async (skill) => {
          diskExists.set(skill.id, await skillExistsOnDisk(skill.localDir));
        }),
      );

      const groups = new Map<string, InstalledSkill[]>();
      for (const skill of targets) {
        const key = `${skill.source}\n${skill.branch}`;
        const list = groups.get(key);
        if (list) list.push(skill);
        else groups.set(key, [skill]);
      }

      const updatedMap = new Map<string, InstalledSkill>();
      const newlyNotifiable: { skill: InstalledSkill; notifyRef: string }[] = [];
      const newlyAutoPulled: InstalledSkill[] = [];

      let updatesAvailable = 0;
      let autoUpdated = 0;
      let errors = 0;

      for (const group of groups.values()) {
        if (stopped) break;
        const { source, branch } = group[0];

        let remoteCommitSha: string;
        try {
          const head = await lsRemoteHead(source, branch, gitEnv);
          remoteCommitSha = head.commitSha;
        } catch (error) {
          const msg = errorMessage(error);
          for (const skill of group) {
            errors++;
            updatedMap.set(skill.id, {
              ...skill,
              lastCheckedAt: now,
              updateStatus: "error",
              lastError: msg,
            });
          }
          continue;
        }

        let groupNeedsClone = false;
        for (const skill of group) {
          const localOk = diskExists.get(skill.id) ?? false;
          const wantsPull =
            Boolean(opts?.autoPull) ||
            (Boolean(opts?.isScheduled) && effectiveAutoUpdate(skill, config));
          const trackMismatch =
            (config.trackMode === "repo" &&
              skill.commitSha !== remoteCommitSha &&
              skill.updateStatus !== "update_available") ||
            (config.trackMode === "subpath" &&
              skill.updateStatus === "update_available" &&
              skill.availableTreeSha === skill.treeSha);

          if (
            skill.checkedRepoSha === remoteCommitSha &&
            skill.commitSha === remoteCommitSha &&
            localOk
          ) {
            continue;
          }
          if (
            skill.checkedRepoSha === remoteCommitSha &&
            localOk &&
            !trackMismatch &&
            !(wantsPull && skill.updateStatus === "update_available")
          ) {
            continue;
          }
          if (skill.checkedRepoSha === remoteCommitSha && !localOk && !wantsPull) {
            continue;
          }
          groupNeedsClone = true;
          break;
        }

        if (!groupNeedsClone) {
          for (const skill of group) {
            const localOk = diskExists.get(skill.id) ?? false;
            const status = !localOk
              ? ("missing_local" as const)
              : skill.updateStatus === "update_available"
                ? ("update_available" as const)
                : ("up_to_date" as const);
            if (status === "update_available") updatesAvailable++;
            updatedMap.set(skill.id, {
              ...skill,
              lastCheckedAt: now,
              updateStatus: status,
              lastError: null,
            });
          }
          continue;
        }

        const tmpDir = await mkdtemp(join(tmpdir(), "skills-sh-check-"));
        try {
          await cloneBloblessNoCheckout(source, branch, tmpDir, gitEnv);

          for (const skill of group) {
            if (stopped) break;
            const localOk = diskExists.get(skill.id) ?? false;
            const wantsPull =
              Boolean(opts?.autoPull) ||
              (Boolean(opts?.isScheduled) && effectiveAutoUpdate(skill, config));

            const remoteTreeSha = await treeShaForSubpath(
              tmpDir,
              skill.subpath,
              gitEnv?.gitTimeoutMs,
            );
            if (!remoteTreeSha) {
              errors++;
              updatedMap.set(skill.id, {
                ...skill,
                checkedRepoSha: remoteCommitSha,
                lastCheckedAt: now,
                updateStatus: "error",
                lastError: `Upstream subpath "${skill.subpath}" no longer exists`,
              });
              continue;
            }

            const hasUpdate =
              config.trackMode === "subpath"
                ? remoteTreeSha !== skill.treeSha
                : remoteCommitSha !== skill.commitSha;
            const needsRestore = !localOk;
            const pendingAlready = skill.updateStatus === "update_available";

            if ((hasUpdate || needsRestore || pendingAlready) && wantsPull) {
              try {
                const pulled = await updateSkillFromClone(
                  tmpDir,
                  skill,
                  home,
                  gitEnv?.gitTimeoutMs,
                );
                const nextSkill: InstalledSkill = {
                  ...skill,
                  name: pulled.name,
                  description: pulled.description,
                  localDir: pulled.localDir,
                  commitSha: remoteCommitSha,
                  treeSha: remoteTreeSha,
                  checkedRepoSha: remoteCommitSha,
                  updatedAt: now,
                  lastCheckedAt: now,
                  updateStatus: "up_to_date",
                  availableCommitSha: null,
                  availableTreeSha: null,
                  lastError: null,
                  lastNotifiedRef: null,
                };
                updatedMap.set(skill.id, nextSkill);
                autoUpdated++;
                newlyAutoPulled.push(nextSkill);
              } catch (error) {
                errors++;
                updatedMap.set(skill.id, {
                  ...skill,
                  checkedRepoSha: remoteCommitSha,
                  lastCheckedAt: now,
                  updateStatus: "error",
                  lastError: errorMessage(error),
                });
              }
            } else if (hasUpdate) {
              const notifyRef =
                config.trackMode === "subpath" ? remoteTreeSha : remoteCommitSha;
              const nextSkill: InstalledSkill = {
                ...skill,
                checkedRepoSha: remoteCommitSha,
                lastCheckedAt: now,
                updateStatus: localOk ? "update_available" : "missing_local",
                availableCommitSha: remoteCommitSha,
                availableTreeSha: remoteTreeSha,
                lastError: null,
              };
              updatedMap.set(skill.id, nextSkill);
              if (localOk) {
                updatesAvailable++;
                if (skill.lastNotifiedRef !== notifyRef) {
                  newlyNotifiable.push({ skill: nextSkill, notifyRef });
                }
              }
            } else if (!localOk) {
              updatedMap.set(skill.id, {
                ...skill,
                checkedRepoSha: remoteCommitSha,
                lastCheckedAt: now,
                updateStatus: "missing_local",
                availableCommitSha: null,
                availableTreeSha: null,
                lastError: null,
              });
            } else {
              updatedMap.set(skill.id, {
                ...skill,
                checkedRepoSha: remoteCommitSha,
                lastCheckedAt: now,
                updateStatus: "up_to_date",
                availableCommitSha: null,
                availableTreeSha: null,
                lastError: null,
              });
            }
          }
        } catch (error) {
          const msg = errorMessage(error);
          for (const skill of group) {
            errors++;
            updatedMap.set(skill.id, {
              ...skill,
              lastCheckedAt: now,
              updateStatus: "error",
              lastError: msg,
            });
          }
        } finally {
          await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      if (
        config.notifyOnUpdate &&
        sendNotification &&
        (newlyNotifiable.length > 0 || newlyAutoPulled.length > 0)
      ) {
        const parts: string[] = [];
        if (newlyNotifiable.length === 1) {
          parts.push(`${newlyNotifiable[0].skill.name} has an update ready.`);
        } else if (newlyNotifiable.length > 1) {
          parts.push(
            `${newlyNotifiable.length} skills have updates (${newlyNotifiable
              .slice(0, 3)
              .map((n) => n.skill.name)
              .join(", ")}).`,
          );
        }
        if (newlyAutoPulled.length === 1) {
          parts.push(`Auto-updated ${newlyAutoPulled[0].name}.`);
        } else if (newlyAutoPulled.length > 1) {
          parts.push(`Auto-updated ${newlyAutoPulled.length} skills.`);
        }

        const title =
          newlyNotifiable.length > 0
            ? newlyNotifiable.length === 1
              ? `Skill update: ${newlyNotifiable[0].skill.name}`
              : `${newlyNotifiable.length} skill updates available`
            : newlyAutoPulled.length === 1
              ? `Skill auto-updated: ${newlyAutoPulled[0].name}`
              : `${newlyAutoPulled.length} skills auto-updated`;

        const keyRefs = [
          ...newlyNotifiable.map((n) => `${n.skill.id}:${n.notifyRef.slice(0, 8)}`),
          ...newlyAutoPulled.map((s) => `${s.id}:${s.commitSha.slice(0, 8)}`),
        ]
          .join(",")
          .slice(0, 96);

        try {
          await sendNotification({
            title,
            body: parts.join(" "),
            key: `skills-sh:${keyRefs}`,
            open: { type: "screen", screenId: "main", params: { tab: "installed" } },
            data: { tab: "installed" },
          });
          for (const item of newlyNotifiable) {
            const existing = updatedMap.get(item.skill.id);
            if (existing) {
              updatedMap.set(item.skill.id, {
                ...existing,
                lastNotifiedRef: item.notifyRef,
              });
            }
          }
        } catch {
          // Notification delivery failure must not fail the update check.
        }
      }

      if (updatedMap.size > 0) {
        await store.patchInstalled((skills) =>
          skills.map((skill) => updatedMap.get(skill.id) ?? skill),
        );
      }

      const lastSummary = {
        checked: targets.length,
        updatesAvailable,
        autoUpdated,
        errors,
      };

      await store.setCheckerStatus({
        checking: false,
        lastRunAt: now,
        lastError: null,
        lastSummary,
      });

      return { ...lastSummary, snapshot: await store.readSnapshot() };
    } catch (error) {
      await store.setCheckerStatus({
        checking: false,
        lastRunAt: now,
        lastError: errorMessage(error),
      });
      throw error;
    }
  }

  function checkNow(opts?: {
    skillIds?: string[];
    autoPull?: boolean;
    isScheduled?: boolean;
  }): Promise<CheckRunResult> {
    if (!opts?.skillIds && !opts?.autoPull && !opts?.isScheduled && activeFullCheck) {
      return activeFullCheck;
    }
    const run = withLock(() => runCheckInternal(opts));
    if (!opts?.skillIds && !opts?.autoPull && !opts?.isScheduled) {
      activeFullCheck = run;
      run.finally(() => {
        if (activeFullCheck === run) {
          activeFullCheck = null;
        }
      });
    }
    return run;
  }

  function applyUpdates(skillIds: string[]): Promise<ApplyUpdatesResult> {
    return withLock(async () => {
      const now = new Date().toISOString();
      const installed = await store.readInstalled();
      const idSet = new Set(skillIds);
      const targets = installed.filter((skill) => idSet.has(skill.id));

      if (targets.length === 0) {
        return { updated: [], failed: [], snapshot: await store.readSnapshot() };
      }

      const groups = new Map<string, InstalledSkill[]>();
      for (const skill of targets) {
        const key = `${skill.source}\n${skill.branch}`;
        const list = groups.get(key);
        if (list) list.push(skill);
        else groups.set(key, [skill]);
      }

      const updated: string[] = [];
      const failed: { id: string; error: string }[] = [];
      const updatedMap = new Map<string, InstalledSkill>();

      for (const group of groups.values()) {
        const { source, branch } = group[0];
        const tmpDir = await mkdtemp(join(tmpdir(), "skills-sh-apply-"));
        try {
          const head = await lsRemoteHead(source, branch, gitEnv);
          await cloneBloblessNoCheckout(source, branch, tmpDir, gitEnv);

          for (const skill of group) {
            try {
              const remoteTreeSha = await treeShaForSubpath(
                tmpDir,
                skill.subpath,
                gitEnv?.gitTimeoutMs,
              );
              if (!remoteTreeSha) {
                throw new Error(`Upstream subpath "${skill.subpath}" no longer exists`);
              }
              const pulled = await updateSkillFromClone(
                tmpDir,
                skill,
                home,
                gitEnv?.gitTimeoutMs,
              );
              updated.push(skill.id);
              updatedMap.set(skill.id, {
                ...skill,
                name: pulled.name,
                description: pulled.description,
                localDir: pulled.localDir,
                commitSha: head.commitSha,
                treeSha: remoteTreeSha,
                checkedRepoSha: head.commitSha,
                updatedAt: now,
                lastCheckedAt: now,
                updateStatus: "up_to_date",
                availableCommitSha: null,
                availableTreeSha: null,
                lastError: null,
                lastNotifiedRef: null,
              });
            } catch (error) {
              const msg = errorMessage(error);
              failed.push({ id: skill.id, error: msg });
              updatedMap.set(skill.id, {
                ...skill,
                lastCheckedAt: now,
                updateStatus: "error",
                lastError: msg,
              });
            }
          }
        } catch (error) {
          const msg = errorMessage(error);
          for (const skill of group) {
            failed.push({ id: skill.id, error: msg });
            updatedMap.set(skill.id, {
              ...skill,
              lastCheckedAt: now,
              updateStatus: "error",
              lastError: msg,
            });
          }
        } finally {
          await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
        }
      }

      if (updatedMap.size > 0) {
        await store.patchInstalled((skills) =>
          skills.map((skill) => updatedMap.get(skill.id) ?? skill),
        );
      }

      return { updated, failed, snapshot: await store.readSnapshot() };
    });
  }

  return {
    start() {
      stopped = false;
      void store.readConfigState().then(({ config }) => {
        if (stopped) return;
        scheduleNext(config.checkIntervalMinutes);
        if (config.checkIntervalMinutes > 0) {
          initialTimer = setTimeout(() => {
            initialTimer = null;
            if (stopped) return;
            void store.readInstalled().then((skills) => {
              if (!stopped && skills.length > 0) {
                void checkNow({ isScheduled: true }).catch(() => undefined);
              }
            });
          }, initialDelayMs);
          initialTimer.unref?.();
        }
      });
    },

    stop() {
      stopped = true;
      clearTimers();
    },

    syncSchedule(intervalMinutes: number) {
      if (stopped) return;
      if (intervalMinutes !== currentIntervalMinutes) {
        scheduleNext(intervalMinutes);
      }
    },

    checkNow,
    applyUpdates,
  };
}
