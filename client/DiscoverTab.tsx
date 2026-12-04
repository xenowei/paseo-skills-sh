import { useRpc } from "@getpaseo/plugin/client";
import {
  copyText,
  ExternalLink,
  FlatList,
  Icon,
  Loading,
  Markdown,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type AutoUpdateMode,
  type InstalledSkill,
  isSafeDirName,
  previewRpc,
  type PreviewSkillResult,
  sanitizeDirName,
  type SearchSkill,
  searchRpc,
} from "../shared/contracts";
import { useDownloadMutation, usePluginState } from "./data";
import {
  Badge,
  Banner,
  Button,
  Chip,
  EmptyState,
  formatInstalls,
  IconButton,
  MONO,
  PathInput,
  Sheet,
  shortSha,
  tildify,
  useKit,
} from "./kit";

const QUICK_TAGS = ["paseo", "react", "typescript", "design", "python", "testing"] as const;

/**
 * SkillsMP lists re-uploaded copies next to originals. A copy usually keeps the original
 * repository in its folder path (e.g. `skills/flpbalada--my-opencode-config--fogg`), so the
 * folder mentioning another repository is a useful, cheap signal.
 */
function isLikelyCopy(item: SearchSkill): boolean {
  const folder = item.skillId.toLowerCase();
  const repo = item.source.toLowerCase();
  const match = /([a-z0-9-]+)--([a-z0-9._-]+)--/.exec(folder);
  if (!match) return false;
  return match[1] !== repo.split("/")[0];
}

function looksValidTargetPath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return trimmed === "~" || /^~[\\/]/.test(trimmed) || trimmed.startsWith("/") || /^[A-Za-z]:[\\/]/.test(trimmed);
}

function joinDisplayPath(dir: string, folder: string): string {
  const base = dir.trim().replace(/[\\/]+$/, "");
  const leaf = folder.trim();
  if (!base) return leaf;
  if (!leaf) return base;
  return `${base}/${leaf}`;
}

export function DiscoverTab() {
  const { colors, compact, t, home } = useKit();
  const toast = useToast();
  const search = useRpc(searchRpc);
  const preview = useRpc(previewRpc);
  const state = usePluginState();
  const downloadMutation = useDownloadMutation();

  const [inputText, setInputText] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [browseKind, setBrowseKind] = useState<"trending" | "all-time">("trending");
  const [origin, setOrigin] = useState<"skills-sh" | "skillsmp">("skills-sh");

  const [previewTarget, setPreviewTarget] = useState<SearchSkill | null>(null);
  const [downloadTarget, setDownloadTarget] = useState<{
    skill: SearchSkill;
    preview?: PreviewSkillResult;
  } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(inputText.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [inputText]);

  const activeQuery = debouncedQuery;
  const searchQuery = useQuery({
    queryKey: ["skillsSh", "search", origin, activeQuery, browseKind],
    queryFn: () =>
      search({
        query: activeQuery,
        limit: 40,
        browse: browseKind,
        origin,
      }),
    staleTime: 60_000,
    // SkillsMP charges a daily quota per call, so short queries stay local.
    enabled: origin === "skillsmp" ? activeQuery.length >= 2 : true,
  });

  const previewQuery = useQuery({
    queryKey: [
      "skillsSh",
      "preview",
      previewTarget?.source ?? "",
      previewTarget?.skillId ?? "",
    ],
    queryFn: () => {
      if (!previewTarget) throw new Error("No preview target");
      return preview({
        source: previewTarget.source,
        skillId: previewTarget.skillId,
        name: previewTarget.name,
      });
    },
    enabled: previewTarget !== null,
    staleTime: 120_000,
  });

  const installedBySkillKey = useMemo(() => {
    const map = new Map<string, InstalledSkill[]>();
    for (const item of state.data?.installed ?? []) {
      const key = `${item.source}\n${item.skillId}`;
      const list = map.get(key);
      if (list) list.push(item);
      else map.set(key, [item]);
    }
    return map;
  }, [state.data?.installed]);

  const snapshot = state.data;
  const quickPickDirs = useMemo(() => {
    const all: { path: string; isSkillHub: boolean }[] = [];
    const seen = new Set<string>();
    const hubSet = new Set(snapshot?.skillHubSources ?? []);
    const add = (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      all.push({ path: trimmed, isSkillHub: hubSet.has(trimmed) });
    };
    if (snapshot?.config.defaultTargetDir) add(snapshot.config.defaultTargetDir);
    for (const dir of snapshot?.config.targetDirs ?? []) add(dir);
    for (const dir of snapshot?.skillHubSources ?? []) add(dir);
    return all;
  }, [snapshot]);

  const defaultTargetDir =
    snapshot?.config.defaultTargetDir || snapshot?.skillHubSources[0] || "~/Skills";

  function openDownload(skill: SearchSkill, preloadedPreview?: PreviewSkillResult) {
    setDownloadTarget({ skill, preview: preloadedPreview });
  }

  const skills = searchQuery.data?.skills ?? [];
  const isLoadingList = searchQuery.isLoading;

  return (
    <View style={{ flex: 1, minHeight: 0, gap: 12 }}>
      {/* Source selector */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("discover.source")}:</Text>
        <Chip
          label={t("discover.sourceSkillsSh")}
          active={origin === "skills-sh"}
          onPress={() => setOrigin("skills-sh")}
        />
        <Chip
          label={t("discover.sourceSkillsMp")}
          active={origin === "skillsmp"}
          onPress={() => setOrigin("skillsmp")}
        />
      </View>

      {/* Search bar */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          flexWrap: compact ? "wrap" : "nowrap",
        }}
      >
        <View
          style={{
            flex: 1,
            minWidth: 200,
            flexDirection: "row",
            alignItems: "center",
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            paddingHorizontal: 10,
            minHeight: 36,
            gap: 8,
          }}
        >
          <Icon name="Search" size={15} color={colors.foregroundMuted} />
          <TextInput
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={() => setDebouncedQuery(inputText.trim())}
            placeholder={
              origin === "skillsmp" ? t("discover.placeholderMp") : t("discover.placeholder")
            }
            placeholderTextColor={colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={{
              flex: 1,
              color: colors.foreground,
              fontSize: 13,
              paddingVertical: 6,
            }}
          />
          {inputText ? (
            <IconButton
              icon="X"
              label={t("discover.clear")}
              onPress={() => {
                setInputText("");
                setDebouncedQuery("");
              }}
            />
          ) : null}
        </View>
        <Button
          icon="Search"
          tone="primary"
          label={t("discover.search")}
          onPress={() => setDebouncedQuery(inputText.trim())}
        />
      </View>

      {/* Browse tabs & quick tags when not searching (skills.sh only: SkillsMP has no browse list) */}
      {activeQuery.length < 2 && origin === "skills-sh" ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Chip
              label={t("discover.trending")}
              active={browseKind === "trending"}
              onPress={() => setBrowseKind("trending")}
            />
            <Chip
              label={t("discover.allTime")}
              active={browseKind === "all-time"}
              onPress={() => setBrowseKind("all-time")}
            />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ flexDirection: "row", alignItems: "center", gap: 6 }}
          >
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, marginRight: 2 }}>
              {t("discover.quickTags")}:
            </Text>
            {QUICK_TAGS.map((tag) => (
              <Chip
                key={tag}
                label={tag}
                active={false}
                onPress={() => {
                  setInputText(tag);
                  setDebouncedQuery(tag);
                }}
              />
            ))}
          </ScrollView>
        </View>
      ) : null}

      {searchQuery.isError ? (
        <Banner
          tone="danger"
          icon="CircleAlert"
          text={t("discover.searchError", {
            error:
              searchQuery.error instanceof Error
                ? searchQuery.error.message
                : String(searchQuery.error),
          })}
          action={<Button icon="RefreshCw" label={t("common.retry")} onPress={() => void searchQuery.refetch()} />}
        />
      ) : null}

      {isLoadingList ? (
        <View style={{ flex: 1, minHeight: 160 }}>
          <Loading />
        </View>
      ) : skills.length === 0 ? (
        <EmptyState
          icon="SearchX"
          title={
            origin === "skillsmp"
              ? activeQuery.length >= 2
                ? t("discover.emptySearchMp")
                : t("discover.emptyMp")
              : activeQuery.length >= 2
                ? t("discover.emptySearch")
                : t("discover.emptyBrowse")
          }
        />
      ) : (
        <FlatList
          style={{ flex: 1, minHeight: 0 }}
          contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
          data={skills}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => {
            const matches = installedBySkillKey.get(`${item.source}\n${item.skillId}`) ?? [];
            const firstMatch = matches[0];
            const hasPendingUpdate = matches.some((m) => m.updateStatus === "update_available");

            return (
              <View
                style={{
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.border,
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
                    gap: 10,
                  }}
                >
                  <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <Text
                        numberOfLines={1}
                        style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}
                      >
                        {item.name}
                      </Text>
                      {item.skillId !== item.name ? (
                        <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
                          {item.skillId}
                        </Text>
                      ) : null}
                      {item.origin === "skillsmp" ? (
                        <Badge tone="info" label={t("discover.sourceSkillsMp")} />
                      ) : null}
                      {isLikelyCopy(item) ? (
                        <Badge tone="warning" icon="TriangleAlert" label={t("discover.likelyCopy")} />
                      ) : null}
                      {firstMatch ? (
                        <Badge
                          tone={
                            hasPendingUpdate
                              ? "warning"
                              : firstMatch.updateStatus === "missing_local"
                                ? "danger"
                                : "success"
                          }
                          icon={hasPendingUpdate ? "RefreshCw" : "CheckCircle2"}
                          label={
                            hasPendingUpdate
                              ? t("installed.status.updateAvailable")
                              : firstMatch.updateStatus === "missing_local"
                                ? t("installed.status.missingLocal")
                                : t("installed.status.upToDate")
                          }
                        />
                      ) : null}
                    </View>

                    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                        <Icon name="FolderGit2" size={12} color={colors.foregroundMuted} />
                        <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
                          {item.source}
                        </Text>
                      </View>
                      {item.origin === "skillsmp" ? (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                          <Icon name="Star" size={12} color={colors.foregroundMuted} />
                          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                            {t("discover.stars", { count: formatInstalls(item.stars ?? 0) })}
                          </Text>
                        </View>
                      ) : (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                          <Icon name="Flame" size={12} color={colors.foregroundMuted} />
                          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                            {t("discover.installs", { count: formatInstalls(item.installs) })}
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Button
                      icon="Eye"
                      label={t("discover.preview")}
                      onPress={() => setPreviewTarget(item)}
                    />
                    <Button
                      icon={firstMatch ? "RefreshCw" : "ArrowDownToLine"}
                      tone={firstMatch ? "default" : "primary"}
                      label={firstMatch ? t("discover.redownload") : t("discover.download")}
                      onPress={() => openDownload(item)}
                    />
                  </View>
                </View>
              </View>
            );
          }}
        />
      )}

      {/* Skill Preview Modal */}
      <Sheet
        title={previewTarget ? previewTarget.name : t("preview.title")}
        icon="Eye"
        open={previewTarget !== null}
        onClose={() => setPreviewTarget(null)}
      >
        {previewQuery.isLoading ? (
          <View style={{ minHeight: 160, justifyContent: "center", alignItems: "center", gap: 10 }}>
            <Loading />
            <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
              {t("preview.loading")}
            </Text>
          </View>
        ) : previewQuery.isError ? (
          <Banner
            tone="danger"
            icon="CircleAlert"
            text={t("preview.failed", {
              error:
                previewQuery.error instanceof Error
                  ? previewQuery.error.message
                  : String(previewQuery.error),
            })}
            action={<Button icon="RefreshCw" label={t("common.retry")} onPress={() => void previewQuery.refetch()} />}
          />
        ) : previewQuery.data ? (
          <View style={{ gap: 14 }}>
            <View
              style={{
                borderRadius: 9,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.surface1,
                padding: 12,
                gap: 8,
              }}
            >
              {previewQuery.data.description ? (
                <Text style={{ color: colors.foreground, fontSize: 13 }}>
                  {previewQuery.data.description}
                </Text>
              ) : null}

              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  {t("preview.repo")}:{" "}
                  <Text style={{ color: colors.foreground, fontFamily: MONO }}>
                    {previewQuery.data.source}
                  </Text>
                </Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  {t("preview.branch")}:{" "}
                  <Text style={{ color: colors.foreground, fontFamily: MONO }}>
                    {previewQuery.data.branch}
                  </Text>
                </Text>
                <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                  {t("preview.subpath")}:{" "}
                  <Text style={{ color: colors.foreground, fontFamily: MONO }}>
                    {previewQuery.data.subpath}
                  </Text>
                </Text>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void copyText(previewQuery.data.commitSha)
                      .then(() => toast.show(t("common.copied"), { variant: "success" }))
                      .catch(() => toast.error(t("common.copyFailed")));
                  }}
                  style={{ flexDirection: "row", alignItems: "center", gap: 5 }}
                >
                  <Icon name="Copy" size={12} color={colors.foregroundMuted} />
                  <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                    {t("preview.commit")}:{" "}
                    <Text style={{ color: colors.foreground, fontFamily: MONO }}>
                      {shortSha(previewQuery.data.commitSha)}
                    </Text>
                  </Text>
                </Pressable>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  {/* SkillsMP results have no skills.sh page, so linking there would 404. */}
                  {previewTarget?.origin === "skillsmp" ? null : (
                    <ExternalLink href={previewQuery.data.skillsShUrl}>
                      <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "500" }}>
                        {t("preview.openSkillsSh")}
                      </Text>
                    </ExternalLink>
                  )}
                  <ExternalLink href={previewQuery.data.repoUrl}>
                    <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "500" }}>
                      {t("preview.openGithub")}
                    </Text>
                  </ExternalLink>
                </View>
              </View>
            </View>

            {previewQuery.data.truncated ? (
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
              <Markdown>{previewQuery.data.body}</Markdown>
            </View>

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button label={t("common.close")} onPress={() => setPreviewTarget(null)} />
              <Button
                icon="ArrowDownToLine"
                tone="primary"
                label={t("preview.downloadAction")}
                onPress={() => {
                  if (!previewTarget) return;
                  const currentTarget = previewTarget;
                  const currentPreview = previewQuery.data;
                  setPreviewTarget(null);
                  openDownload(currentTarget, currentPreview);
                }}
              />
            </View>
          </View>
        ) : null}
      </Sheet>

      {/* Download Modal */}
      {downloadTarget ? (
        <DownloadModal
          skill={downloadTarget.skill}
          preview={downloadTarget.preview}
          defaultTargetDir={defaultTargetDir}
          quickPickDirs={quickPickDirs}
          home={home}
          defaultAutoPull={snapshot?.config.autoPull ?? false}
          pending={downloadMutation.isPending}
          onClose={() => setDownloadTarget(null)}
          onDownload={async (payload) => {
            const res = await downloadMutation.mutateAsync(payload);
            if (res.status === "downloaded") {
              toast.show(
                t("download.success", {
                  name: res.skill.name,
                  sha: shortSha(res.skill.commitSha),
                  dir: tildify(res.skill.localDir, home),
                }),
                { variant: "success", durationMs: 3200 },
              );
              setDownloadTarget(null);
            }
            return res;
          }}
        />
      ) : null}
    </View>
  );
}

function DownloadModal({
  skill,
  preview,
  defaultTargetDir,
  quickPickDirs,
  home,
  defaultAutoPull,
  pending,
  onClose,
  onDownload,
}: {
  skill: SearchSkill;
  preview?: PreviewSkillResult;
  defaultTargetDir: string;
  quickPickDirs: { path: string; isSkillHub: boolean }[];
  home: string;
  defaultAutoPull: boolean;
  pending: boolean;
  onClose(): void;
  onDownload(input: {
    source: string;
    skillId: string;
    name?: string;
    installs?: number;
    subpath?: string;
    targetDir: string;
    dirName?: string;
    overwrite: boolean;
    autoUpdate: AutoUpdateMode;
  }): Promise<{ status: "downloaded" } | { status: "exists"; localDir: string }>;
}) {
  const { colors, t } = useKit();
  const [targetDir, setTargetDir] = useState(defaultTargetDir);
  const [dirName, setDirName] = useState(
    preview?.dirName || sanitizeDirName(skill.skillId || skill.name),
  );
  const [autoUpdate, setAutoUpdate] = useState<AutoUpdateMode>("inherit");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [existsPromptPath, setExistsPromptPath] = useState<string | null>(null);

  async function submit(overwrite: boolean) {
    setErrorMsg(null);
    if (!looksValidTargetPath(targetDir)) {
      setErrorMsg(t("download.invalidTarget"));
      return;
    }
    const trimmedDirName = dirName.trim();
    if (!isSafeDirName(trimmedDirName)) {
      setErrorMsg(t("download.invalidDirName"));
      return;
    }
    try {
      const res = await onDownload({
        source: skill.source,
        skillId: skill.skillId,
        name: skill.name,
        installs: skill.installs,
        subpath: skill.subpath,
        targetDir: targetDir.trim(),
        dirName: trimmedDirName,
        overwrite,
        autoUpdate,
      });
      if (res.status === "exists") {
        setExistsPromptPath(res.localDir);
      }
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <Sheet title={t("download.title")} icon="ArrowDownToLine" open onClose={onClose}>
      <View style={{ gap: 14 }}>
        <View
          style={{
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: colors.surface1,
            padding: 10,
            gap: 4,
          }}
        >
          <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>
            {skill.name}
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
            {skill.source} · {skill.skillId}
          </Text>
        </View>

        {existsPromptPath ? (
          <View style={{ gap: 12 }}>
            <Banner
              tone="warning"
              icon="TriangleAlert"
              text={t("download.existsBody", { path: tildify(existsPromptPath, home) })}
            />
            {errorMsg ? (
              <Banner tone="danger" icon="CircleAlert" text={errorMsg} />
            ) : null}
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button
                icon="ArrowLeft"
                label={t("common.back")}
                disabled={pending}
                onPress={() => setExistsPromptPath(null)}
              />
              <Button
                icon="RefreshCw"
                tone="primary"
                label={pending ? t("download.downloading") : t("download.confirmOverwrite")}
                disabled={pending}
                onPress={() => void submit(true)}
              />
            </View>
          </View>
        ) : (
          <>
            <View style={{ gap: 6 }}>
              <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                {t("download.targetDir")}
              </Text>
              {quickPickDirs.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {quickPickDirs.map((item) => (
                    <Chip
                      key={item.path}
                      label={
                        item.isSkillHub
                          ? `${tildify(item.path, home)} · ${t("download.skillHubDetected")}`
                          : tildify(item.path, home)
                      }
                      active={targetDir.trim() === item.path}
                      onPress={() => setTargetDir(item.path)}
                    />
                  ))}
                </View>
              ) : null}
              <PathInput
                value={targetDir}
                onChangeText={setTargetDir}
                placeholder={t("download.targetPlaceholder")}
                disabled={pending}
              />
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                {t("download.dirName")}
              </Text>
              <View
                style={{
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface2,
                  paddingHorizontal: 10,
                  minHeight: 36,
                  justifyContent: "center",
                }}
              >
                <TextInput
                  value={dirName}
                  onChangeText={setDirName}
                  editable={!pending}
                  placeholder={t("download.dirNamePlaceholder")}
                  placeholderTextColor={colors.foregroundMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={{
                    color: colors.foreground,
                    fontSize: 13,
                    fontFamily: MONO,
                    paddingVertical: 6,
                  }}
                />
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
                {t("download.destination")}:{" "}
                <Text style={{ color: colors.foreground, fontFamily: MONO }}>
                  {tildify(joinDisplayPath(targetDir, dirName), home)}
                </Text>
              </Text>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
                {t("download.autoUpdate")}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {(["inherit", "always", "manual"] as const).map((mode) => (
                  <Chip
                    key={mode}
                    label={
                      mode === "inherit"
                        ? t("installed.mode.inherit", {
                            state: defaultAutoPull ? t("installed.on") : t("installed.off"),
                          })
                        : t(`installed.mode.${mode}`)
                    }
                    active={autoUpdate === mode}
                    onPress={() => setAutoUpdate(mode)}
                  />
                ))}
              </View>
            </View>

            <Banner tone="info" icon="Blocks" text={t("download.skillHubHint")} />

            {errorMsg ? <Banner tone="danger" icon="CircleAlert" text={errorMsg} /> : null}

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
              <Button label={t("common.cancel")} disabled={pending} onPress={onClose} />
              <Button
                icon="ArrowDownToLine"
                tone="primary"
                label={pending ? t("download.downloading") : t("download.submit")}
                disabled={pending}
                onPress={() => void submit(false)}
              />
            </View>
          </>
        )}
      </View>
    </Sheet>
  );
}
