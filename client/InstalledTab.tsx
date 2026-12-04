import { useRpc } from "@getpaseo/plugin/client";
import {
  copyText,
  ExternalLink,
  FlatList,
  Icon,
  Loading,
  Markdown,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type AutoUpdateMode,
  type InstalledSkill,
  readLocalSkillRpc,
} from "../shared/contracts";
import {
  useApplyUpdatesMutation,
  useCheckUpdatesMutation,
  usePluginState,
  useRemoveSkillMutation,
  useSetAutoUpdateMutation,
} from "./data";
import {
  Badge,
  type BadgeTone,
  Banner,
  Button,
  Chip,
  EmptyState,
  formatFutureTime,
  formatRelativeTime,
  IconButton,
  MONO,
  Sheet,
  shortSha,
  tildify,
  useKit,
} from "./kit";

type FilterKind = "all" | "updates" | "issues";

function statusMeta(
  skill: InstalledSkill,
): { tone: BadgeTone; icon: string; key: "upToDate" | "updateAvailable" | "missingLocal" | "error" } {
  switch (skill.updateStatus) {
    case "update_available":
      return { tone: "warning", icon: "RefreshCw", key: "updateAvailable" };
    case "missing_local":
      return { tone: "danger", icon: "FolderX", key: "missingLocal" };
    case "error":
      return { tone: "danger", icon: "CircleAlert", key: "error" };
    default:
      return { tone: "success", icon: "CheckCircle2", key: "upToDate" };
  }
}

export function InstalledTab() {
  const { colors, compact, t, home } = useKit();
  const toast = useToast();
  const state = usePluginState();
  const readLocal = useRpc(readLocalSkillRpc);
  const checkUpdates = useCheckUpdatesMutation();
  const applyUpdates = useApplyUpdatesMutation();
  const setAutoUpdate = useSetAutoUpdateMutation();
  const removeSkill = useRemoveSkillMutation();

  const [filter, setFilter] = useState<FilterKind>("all");
  const [searchText, setSearchText] = useState("");
  const [docTarget, setDocTarget] = useState<InstalledSkill | null>(null);
  const [removeTarget, setRemoveTarget] = useState<InstalledSkill | null>(null);
  const [updatingIds, setUpdatingIds] = useState<ReadonlySet<string>>(new Set());

  const localDocQuery = useQuery({
    queryKey: ["skillsSh", "localDoc", docTarget?.id ?? "", docTarget?.updatedAt ?? ""],
    queryFn: () => {
      if (!docTarget) throw new Error("No target");
      return readLocal({ id: docTarget.id });
    },
    enabled: docTarget !== null,
  });

  const snapshot = state.data;
  const installed = snapshot?.installed ?? [];
  const pendingSkills = useMemo(
    () => installed.filter((s) => s.updateStatus === "update_available"),
    [installed],
  );
  const issueSkills = useMemo(
    () =>
      installed.filter(
        (s) => s.updateStatus === "missing_local" || s.updateStatus === "error",
      ),
    [installed],
  );

  const visibleSkills = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return installed.filter((item) => {
      if (filter === "updates" && item.updateStatus !== "update_available") return false;
      if (
        filter === "issues" &&
        item.updateStatus !== "missing_local" &&
        item.updateStatus !== "error"
      ) {
        return false;
      }
      if (!q) return true;
      return [item.name, item.skillId, item.source, item.subpath, item.localDir].some((val) =>
        val.toLowerCase().includes(q),
      );
    });
  }, [installed, filter, searchText]);

  async function handleCheckNow() {
    try {
      const res = await checkUpdates.mutateAsync({});
      if (res.errors > 0) {
        toast.error(t("installed.checkErrors", { checked: res.checked, errors: res.errors }));
      } else {
        toast.show(
          t("installed.checkDone", {
            checked: res.checked,
            updates: res.updatesAvailable,
            pulled: res.autoUpdated,
          }),
          { variant: res.updatesAvailable > 0 ? "info" : "success" },
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  }

  async function handleApplyUpdates(ids: string[]) {
    if (ids.length === 0) return;
    setUpdatingIds((prev) => new Set([...prev, ...ids]));
    try {
      const res = await applyUpdates.mutateAsync({ skillIds: ids });
      if (res.failed.length > 0) {
        toast.error(t("installed.updateFailed", { error: res.failed[0].error }));
      } else if (res.updated.length > 0) {
        toast.show(t("installed.updatedToast", { count: res.updated.length }), {
          variant: "success",
        });
      }
    } catch (error) {
      toast.error(t("installed.updateFailed", { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setUpdatingIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
    }
  }

  if (state.isLoading || !snapshot) {
    return (
      <View style={{ flex: 1, minHeight: 160 }}>
        <Loading />
      </View>
    );
  }

  const checking = snapshot.checker.checking || checkUpdates.isPending;
  const nextLabel = formatFutureTime(snapshot.checker.nextRunAt, t);

  return (
    <View style={{ flex: 1, minHeight: 0, gap: 12 }}>
      {/* Header summary & actions */}
      <View
        style={{
          flexDirection: compact ? "column" : "row",
          alignItems: compact ? "flex-start" : "center",
          justifyContent: "space-between",
          gap: 10,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
          padding: 12,
        }}
      >
        <View style={{ gap: 3 }}>
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {t("installed.summary", {
              total: installed.length,
              pending: pendingSkills.length,
            })}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              {t("installed.lastCheck", {
                time: formatRelativeTime(snapshot.checker.lastRunAt, t),
              })}
            </Text>
            {nextLabel ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                · {t("installed.nextCheck", { time: nextLabel })}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <Button
            icon="RefreshCw"
            label={checking ? t("installed.checking") : t("installed.checkNow")}
            disabled={checking || installed.length === 0}
            onPress={() => void handleCheckNow()}
          />
          {pendingSkills.length > 0 ? (
            <Button
              icon="Download"
              tone="primary"
              label={
                applyUpdates.isPending
                  ? t("installed.updating")
                  : t("installed.updateAll", { count: pendingSkills.length })
              }
              disabled={applyUpdates.isPending}
              onPress={() => void handleApplyUpdates(pendingSkills.map((s) => s.id))}
            />
          ) : null}
        </View>
      </View>

      {pendingSkills.length > 0 ? (
        <Banner
          tone="warning"
          icon="RefreshCw"
          text={t("installed.pendingBanner", { count: pendingSkills.length })}
          action={
            <Button
              icon="Download"
              tone="primary"
              label={t("installed.updateAll", { count: pendingSkills.length })}
              disabled={applyUpdates.isPending}
              onPress={() => void handleApplyUpdates(pendingSkills.map((s) => s.id))}
            />
          }
        />
      ) : null}

      {/* Filters */}
      {installed.length > 0 ? (
        <View
          style={{
            flexDirection: compact ? "column" : "row",
            alignItems: compact ? "stretch" : "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <Chip
              label={t("installed.filterAll", { count: installed.length })}
              active={filter === "all"}
              onPress={() => setFilter("all")}
            />
            <Chip
              label={t("installed.filterUpdates", { count: pendingSkills.length })}
              active={filter === "updates"}
              onPress={() => setFilter("updates")}
            />
            <Chip
              label={t("installed.filterIssues", { count: issueSkills.length })}
              active={filter === "issues"}
              onPress={() => setFilter("issues")}
            />
          </View>

          {installed.length > 3 ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                borderRadius: 8,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
                paddingHorizontal: 8,
                minHeight: 32,
                minWidth: compact ? undefined : 220,
                gap: 6,
              }}
            >
              <Icon name="Search" size={14} color={colors.foregroundMuted} />
              <TextInput
                value={searchText}
                onChangeText={setSearchText}
                placeholder={t("installed.filterPlaceholder")}
                placeholderTextColor={colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={{ flex: 1, color: colors.foreground, fontSize: 12, paddingVertical: 4 }}
              />
              {searchText ? (
                <IconButton icon="X" label={t("discover.clear")} onPress={() => setSearchText("")} />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {installed.length === 0 ? (
        <EmptyState
          icon="Inbox"
          title={t("installed.empty")}
          hint={t("installed.emptyHint")}
        />
      ) : visibleSkills.length === 0 ? (
        <EmptyState icon="SearchX" title={t("installed.emptyFiltered")} />
      ) : (
        <FlatList
          style={{ flex: 1, minHeight: 0 }}
          contentContainerStyle={{ gap: 10, paddingBottom: 16 }}
          data={visibleSkills}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const meta = statusMeta(item);
            const busy = updatingIds.has(item.id);
            const isUpdateOrMissing =
              item.updateStatus === "update_available" ||
              item.updateStatus === "missing_local" ||
              item.updateStatus === "error";

            const repoUrl = `https://github.com/${item.source}`;

            return (
              <View
                style={{
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor:
                    item.updateStatus === "update_available"
                      ? colors.statusWarning
                      : item.updateStatus === "error" || item.updateStatus === "missing_local"
                        ? colors.statusDanger
                        : colors.border,
                  backgroundColor: colors.surface1,
                  padding: 12,
                  gap: 8,
                }}
              >
                <View
                  style={{
                    flexDirection: compact ? "column" : "row",
                    alignItems: compact ? "flex-start" : "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>
                        {item.name}
                      </Text>
                      <Badge
                        tone={meta.tone}
                        icon={meta.icon}
                        label={t(`installed.status.${meta.key}`)}
                      />
                    </View>
                    {item.description ? (
                      <Text
                        numberOfLines={2}
                        style={{ color: colors.foregroundMuted, fontSize: 12 }}
                      >
                        {item.description}
                      </Text>
                    ) : null}
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {isUpdateOrMissing ? (
                      <Button
                        icon="Download"
                        tone="primary"
                        label={
                          item.updateStatus === "missing_local"
                            ? t("installed.restoreOne")
                            : t("installed.updateOne")
                        }
                        disabled={busy}
                        onPress={() => void handleApplyUpdates([item.id])}
                      />
                    ) : null}
                    <Button
                      icon="Eye"
                      label={t("installed.viewDoc")}
                      disabled={item.updateStatus === "missing_local"}
                      onPress={() => setDocTarget(item)}
                    />
                    <IconButton
                      icon="Trash2"
                      color={colors.statusDanger}
                      label={t("installed.remove")}
                      onPress={() => setRemoveTarget(item)}
                    />
                  </View>
                </View>

                {/* Tracked Git & path metadata */}
                <View style={{ gap: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    <ExternalLink href={repoUrl}>
                      <Text style={{ color: colors.accent, fontSize: 12, fontFamily: MONO }}>
                        {item.source}
                      </Text>
                    </ExternalLink>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
                      {item.branch} · {item.subpath}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        const shaToCopy = item.availableCommitSha ?? item.commitSha;
                        void copyText(shaToCopy)
                          .then(() => toast.show(t("common.copied"), { variant: "success" }))
                          .catch(() => toast.error(t("common.copyFailed")));
                      }}
                      style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                    >
                      <Icon name="Copy" size={11} color={colors.foregroundMuted} />
                      <Text style={{ color: colors.foreground, fontSize: 12, fontFamily: MONO }}>
                        {shortSha(item.commitSha)}
                        {item.availableCommitSha && item.availableCommitSha !== item.commitSha
                          ? ` → ${shortSha(item.availableCommitSha)}`
                          : ""}
                      </Text>
                    </Pressable>
                  </View>

                  <Text
                    numberOfLines={1}
                    style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}
                  >
                    {tildify(item.localDir, home)}
                  </Text>
                </View>

                {item.lastError ? (
                  <Text style={{ color: colors.statusDanger, fontSize: 12 }}>
                    {item.lastError}
                  </Text>
                ) : null}

                {/* Per-skill auto-update mode */}
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: 8,
                    paddingTop: 4,
                    borderTopWidth: 1,
                    borderTopColor: colors.border,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                      {t("installed.autoUpdate")}
                    </Text>
                    {(["inherit", "always", "manual"] as AutoUpdateMode[]).map((mode) => (
                      <Chip
                        key={mode}
                        label={
                          mode === "inherit"
                            ? t("installed.mode.inherit", {
                                state: snapshot.config.autoPull
                                  ? t("installed.on")
                                  : t("installed.off"),
                              })
                            : t(`installed.mode.${mode}`)
                        }
                        active={item.autoUpdate === mode}
                        onPress={() => {
                          if (item.autoUpdate === mode) return;
                          void setAutoUpdate.mutateAsync({ id: item.id, autoUpdate: mode });
                        }}
                      />
                    ))}
                  </View>

                  <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                    {t("installed.lastCheck", {
                      time: formatRelativeTime(item.lastCheckedAt, t),
                    })}
                  </Text>
                </View>
              </View>
            );
          }}
        />
      )}

      {/* Local SKILL.md modal */}
      <Sheet
        title={docTarget ? `${docTarget.name} · SKILL.md` : t("installed.localTitle")}
        icon="FileText"
        open={docTarget !== null}
        onClose={() => setDocTarget(null)}
      >
        {localDocQuery.isLoading ? (
          <View style={{ minHeight: 140 }}>
            <Loading />
          </View>
        ) : localDocQuery.isError ? (
          <Banner
            tone="danger"
            icon="CircleAlert"
            text={t("installed.localLoadError", {
              error:
                localDocQuery.error instanceof Error
                  ? localDocQuery.error.message
                  : String(localDocQuery.error),
            })}
          />
        ) : localDocQuery.data ? (
          <View style={{ gap: 10 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
              {tildify(localDocQuery.data.localDir, home)}
            </Text>
            {localDocQuery.data.truncated ? (
              <Banner tone="warning" icon="TriangleAlert" text={t("preview.truncated")} />
            ) : null}
            <View
              style={{
                borderRadius: 9,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
                padding: 12,
              }}
            >
              <Markdown>{localDocQuery.data.body}</Markdown>
            </View>
          </View>
        ) : null}
      </Sheet>

      {/* Remove confirmation modal */}
      {removeTarget ? (
        <Sheet
          title={t("remove.title")}
          icon="Trash2"
          open
          onClose={() => setRemoveTarget(null)}
        >
          <View style={{ gap: 14 }}>
            <Text style={{ color: colors.foreground, fontSize: 13 }}>
              {t("remove.body", {
                name: removeTarget.name,
                path: tildify(removeTarget.localDir, home),
              })}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
              <Button
                label={t("common.cancel")}
                disabled={removeSkill.isPending}
                onPress={() => setRemoveTarget(null)}
              />
              <Button
                label={t("remove.untrackOnly")}
                disabled={removeSkill.isPending}
                onPress={async () => {
                  const current = removeTarget;
                  await removeSkill.mutateAsync({ id: current.id, deleteFiles: false });
                  toast.show(t("remove.doneUntracked", { name: current.name }), {
                    variant: "success",
                  });
                  setRemoveTarget(null);
                }}
              />
              <Button
                icon="Trash2"
                tone="danger"
                label={t("remove.deleteFiles")}
                disabled={removeSkill.isPending}
                onPress={async () => {
                  const current = removeTarget;
                  try {
                    await removeSkill.mutateAsync({ id: current.id, deleteFiles: true });
                    toast.show(t("remove.doneDeleted", { name: current.name }), {
                      variant: "success",
                    });
                    setRemoveTarget(null);
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : String(error));
                  }
                }}
              />
            </View>
          </View>
        </Sheet>
      ) : null}
    </View>
  );
}
