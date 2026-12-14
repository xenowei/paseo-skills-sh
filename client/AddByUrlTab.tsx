import {
  copyText,
  ExternalLink,
  Icon,
  Loading,
  ScrollView,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type AutoUpdateMode,
  type GithubSkillTarget,
  isSafeDirName,
  type InstalledSkill,
  type PreviewSkillResult,
} from "../shared/contracts";
import { useAddFromGithubUrlMutation, useInspectGithubUrlMutation, usePluginState } from "./data";
import {
  Badge,
  Banner,
  Button,
  Chip,
  EmptyState,
  FieldLabel,
  MarkdownBox,
  MONO,
  PathInput,
  shortSha,
  TextField,
  tildify,
  useKit,
} from "./kit";

function looksValidTargetPath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return (
    trimmed === "~" ||
    /^~[\\/]/.test(trimmed) ||
    trimmed.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(trimmed)
  );
}

function joinDisplayPath(dir: string, folder: string): string {
  const base = dir.trim().replace(/[\\/]+$/, "");
  const leaf = folder.trim();
  if (!base) return leaf;
  if (!leaf) return base;
  return `${base}/${leaf}`;
}

interface Inspected {
  target: GithubSkillTarget;
  body: string;
  truncated: boolean;
  repoUrl: string;
}

/**
 * Adds a skill by pasting a GitHub repository, folder or SKILL.md URL. The branch and subpath
 * from the URL are pinned, so scheduled update checks follow that branch.
 */
export function AddByUrlTab() {
  const { colors, compact, t, home } = useKit();
  const toast = useToast();
  const state = usePluginState();
  const inspect = useInspectGithubUrlMutation();
  const add = useAddFromGithubUrlMutation();

  const snapshot = state.data;
  const defaultTargetDir =
    snapshot?.config.defaultTargetDir || snapshot?.skillHubSources[0] || "~/Skills";
  const defaultAutoPull = snapshot?.config.autoPull ?? false;

  const [url, setUrl] = useState("");
  const [inspected, setInspected] = useState<Inspected | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [targetDir, setTargetDir] = useState("");
  const [dirName, setDirName] = useState("");
  const [autoUpdate, setAutoUpdate] = useState<AutoUpdateMode>("inherit");
  const [existsPrompt, setExistsPrompt] = useState<string | null>(null);

  const quickPickDirs = useMemo(() => {
    const dirs: string[] = [];
    const seen = new Set<string>();
    const push = (path: string) => {
      const trimmed = path.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      dirs.push(trimmed);
    };
    if (snapshot?.config.defaultTargetDir) push(snapshot.config.defaultTargetDir);
    for (const dir of snapshot?.config.targetDirs ?? []) push(dir);
    for (const source of snapshot?.skillHubSources ?? []) push(source);
    for (const item of snapshot?.installed ?? []) push(item.targetRoot);
    return dirs;
  }, [snapshot]);

  const conflict = useMemo(() => {
    if (!inspected) return null;
    const trimmed = dirName.trim();
    if (!trimmed) return null;
    const root = targetDir.trim().replace(/[\\/]+$/, "");
    return (
      (snapshot?.installed ?? []).find(
        (item: InstalledSkill) =>
          item.dirName === trimmed &&
          (item.localDir.replace(/[\\/]+$/, "") === `${root}/${trimmed}` ||
            item.subpath !== inspected.target.subpath),
      ) ?? null
    );
  }, [dirName, inspected, snapshot, targetDir]);

  async function runInspect() {
    if (inspect.isPending || add.isPending) return;
    setInspected(null);
    setErrorMsg(null);
    setExistsPrompt(null);
    try {
      const result = await inspect.mutateAsync({ url: url.trim() });
      setInspected(result);
      setTargetDir((prev) => prev || defaultTargetDir);
      setDirName(result.target.dirName);
    } catch (error) {
      setInspected(null);
      setErrorMsg(
        t("addByUrl.failed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  }

  async function submit(overwrite: boolean) {
    if (!inspected || inspect.isPending || add.isPending) return;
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
      const res = await add.mutateAsync({
        target: inspected.target,
        targetDir: targetDir.trim(),
        dirName: trimmedDirName,
        overwrite,
        autoUpdate,
      });
      if (res.status === "preview_unavailable") {
        setInspected(null);
        setExistsPrompt(null);
        setErrorMsg(t("addByUrl.previewUnavailable"));
        return;
      }
      if (res.status === "exists") {
        setExistsPrompt(res.localDir);
        return;
      }
      toast.show(
        t("download.success", {
          name: res.skill.name,
          sha: shortSha(res.skill.commitSha),
          dir: tildify(res.skill.localDir, home),
        }),
        { variant: "success", durationMs: 3200 },
      );
      setInspected(null);
      setUrl("");
      setExistsPrompt(null);
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <View style={{ flex: 1, minHeight: 0, gap: 12 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
          {t("addByUrl.title")}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
          {t("addByUrl.hint")}
        </Text>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          flexWrap: compact ? "wrap" : "nowrap",
        }}
      >
        <TextField
          surface="toolbar"
          size="md"
          icon="Github"
          value={url}
          disabled={inspect.isPending || add.isPending}
          onChangeText={(next) => {
            setUrl(next);
            setInspected(null);
            setExistsPrompt(null);
            setErrorMsg(null);
          }}
          onClear={() => {
            setUrl("");
            setInspected(null);
            setExistsPrompt(null);
            setErrorMsg(null);
          }}
          clearLabel={t("discover.clear")}
          onSubmitEditing={() => void runInspect()}
          placeholder={t("addByUrl.placeholder")}
          returnKeyType="search"
          style={{ flex: 1, minWidth: 200 }}
        />
        <Button
          size="md"
          icon="Search"
          tone="primary"
          label={inspect.isPending ? t("addByUrl.inspecting") : t("addByUrl.inspect")}
          disabled={inspect.isPending || add.isPending || !url.trim()}
          onPress={() => void runInspect()}
        />
      </View>

      {errorMsg ? <Banner tone="danger" icon="CircleAlert" text={errorMsg} /> : null}

      {inspect.isPending ? (
        <View
          style={{
            flex: 1,
            minHeight: 140,
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
          }}
        >
          <Loading />
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>
            {t("addByUrl.inspecting")}
          </Text>
        </View>
      ) : !inspected ? (
        <EmptyState icon="Link" title={t("addByUrl.emptyTitle")} hint={t("addByUrl.hint")} />
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12, paddingBottom: 16 }}>
          <View
            style={{
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              padding: 14,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={{ color: colors.foreground, fontSize: 14, fontWeight: "600" }}>
                {inspected.target.name}
              </Text>
              <Badge tone="info" icon="GitBranch" label={inspected.target.branch} />
              {inspected.target.ref !== inspected.target.branch ? (
                <Badge tone="muted" label={inspected.target.ref} />
              ) : null}
            </View>
            {inspected.target.description ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
                {inspected.target.description}
              </Text>
            ) : null}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Icon name="FolderGit2" size={12} color={colors.foregroundMuted} />
                <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
                  {inspected.target.source}
                  {inspected.target.subpath === "." ? "" : `/${inspected.target.subpath}`}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void copyText(inspected.target.commitSha)
                    .then(() => toast.show(t("common.copied"), { variant: "success" }))
                    .catch(() => toast.error(t("common.copyFailed")));
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
              >
                <Icon name="Copy" size={12} color={colors.foregroundMuted} />
                <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
                  {shortSha(inspected.target.commitSha)}
                </Text>
              </Pressable>
              <ExternalLink href={inspected.repoUrl}>
                <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "500" }}>
                  {t("preview.openGithub")}
                </Text>
              </ExternalLink>
            </View>
            <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
              {t("addByUrl.branchHint", {
                branch: inspected.target.branch,
                sha: shortSha(inspected.target.commitSha),
              })}
            </Text>
          </View>

          <MarkdownBox
            content={inspected.body}
            title="SKILL.md"
            maxHeight={260}
            truncatedLabel={inspected.truncated ? t("preview.truncated") : null}
          />

          <View
            style={{
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface1,
              padding: 14,
              gap: 12,
            }}
          >
            <View style={{ gap: 6 }}>
              <FieldLabel>{t("download.targetDir")}</FieldLabel>
              {quickPickDirs.length > 0 ? (
                <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                  {quickPickDirs.map((dir) => (
                    <Chip
                      key={dir}
                      label={tildify(dir, home)}
                      active={targetDir.trim() === dir}
                      onPress={() => setTargetDir(dir)}
                    />
                  ))}
                </View>
              ) : null}
              <PathInput
                value={targetDir}
                onChangeText={setTargetDir}
                placeholder={t("download.targetPlaceholder")}
                disabled={add.isPending}
              />
            </View>

            <View style={{ gap: 6 }}>
              <FieldLabel>{t("download.dirName")}</FieldLabel>
              <TextField
                surface="field"
                size="md"
                mono
                value={dirName}
                onChangeText={setDirName}
                invalid={Boolean(dirName.trim()) && !isSafeDirName(dirName.trim())}
                placeholder={t("download.dirNamePlaceholder")}
                disabled={add.isPending}
              />
              {dirName.trim() && !isSafeDirName(dirName.trim()) ? (
                <Text style={{ color: colors.statusDanger, fontSize: 12 }}>
                  {t("download.invalidDirName")}
                </Text>
              ) : null}
            </View>

            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
              {t("download.destination")}:{" "}
              <Text style={{ color: colors.foreground, fontFamily: MONO }}>
                {tildify(joinDisplayPath(targetDir, dirName), home)}
              </Text>
            </Text>

            <View style={{ gap: 6 }}>
              <FieldLabel>{t("download.autoUpdate")}</FieldLabel>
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

            {conflict ? (
              <Banner tone="warning" icon="TriangleAlert" text={t("addByUrl.conflict")} />
            ) : null}

            {existsPrompt ? (
              <Banner
                tone="warning"
                icon="TriangleAlert"
                text={t("download.existsBody", { path: tildify(existsPrompt, home) })}
                action={
                  <Button
                    tone="danger"
                    label={t("download.confirmOverwrite")}
                    disabled={add.isPending}
                    onPress={() => void submit(true)}
                  />
                }
              />
            ) : null}

            <View
              style={{
                flexDirection: "row",
                justifyContent: "flex-end",
                gap: 8,
                paddingTop: 12,
                borderTopWidth: 1,
                borderTopColor: colors.border,
              }}
            >
              <Button
                label={t("common.cancel")}
                disabled={add.isPending}
                onPress={() => {
                  setInspected(null);
                  setExistsPrompt(null);
                  setErrorMsg(null);
                }}
              />
              <Button
                icon="ArrowDownToLine"
                tone="primary"
                label={add.isPending ? t("download.downloading") : t("download.submit")}
                disabled={add.isPending}
                onPress={() => void submit(false)}
              />
            </View>
          </View>
        </ScrollView>
      )}
    </View>
  );
}

export type { PreviewSkillResult };
