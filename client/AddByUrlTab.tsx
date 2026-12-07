import { copyText, ExternalLink, Icon, Markdown, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  type AutoUpdateMode,
  type GithubSkillTarget,
  isSafeDirName,
  type InstalledSkill,
  sanitizeDirName,
  type PreviewSkillResult,
} from "../shared/contracts";
import { useAddFromGithubUrlMutation, useInspectGithubUrlMutation, usePluginState } from "./data";
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  MONO,
  PathInput,
  shortSha,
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
  const { colors, t, home } = useKit();
  const toast = useToast();
  const state = usePluginState();
  const inspect = useInspectGithubUrlMutation();
  const add = useAddFromGithubUrlMutation();

  const snapshot = state.data;
  const defaultTargetDir =
    snapshot?.config.defaultTargetDir || snapshot?.skillHubSources[0] || "~/Skills";

  const [url, setUrl] = useState("");
  const [inspected, setInspected] = useState<Inspected | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [targetDir, setTargetDir] = useState("");
  const [dirName, setDirName] = useState("");
  const [autoUpdate, setAutoUpdate] = useState<AutoUpdateMode>("inherit");
  const [existsPrompt, setExistsPrompt] = useState<string | null>(null);

  const quickPickDirs = useMemo(() => {
    const dirs: { path: string; isSkillHub: boolean }[] = [];
    const seen = new Set<string>();
    const push = (path: string, isSkillHub: boolean) => {
      const trimmed = path.trim();
      if (!trimmed || seen.has(trimmed)) return;
      seen.add(trimmed);
      dirs.push({ path: trimmed, isSkillHub });
    };
    for (const source of snapshot?.skillHubSources ?? []) push(source, true);
    for (const dir of snapshot?.config.targetDirs ?? []) push(dir, false);
    for (const item of snapshot?.installed ?? []) push(item.targetRoot, false);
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
      <View style={{ gap: 6 }}>
        <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
          {t("addByUrl.title")}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
          {t("addByUrl.hint")}
        </Text>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          style={{
            flex: 1,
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
          <Icon name="Github" size={15} color={colors.foregroundMuted} />
          <TextInput
            value={url}
            editable={!inspect.isPending && !add.isPending}
            onChangeText={(next: string) => {
              setUrl(next);
              setInspected(null);
              setExistsPrompt(null);
              setErrorMsg(null);
            }}
            onSubmitEditing={() => void runInspect()}
            placeholder={t("addByUrl.placeholder")}
            placeholderTextColor={colors.foregroundMuted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={{ flex: 1, color: colors.foreground, fontSize: 13, paddingVertical: 6 }}
          />
        </View>
        <Button
          icon="Search"
          tone="primary"
          label={inspect.isPending ? t("addByUrl.inspecting") : t("addByUrl.inspect")}
          onPress={() => void runInspect()}
        />
      </View>

      {errorMsg ? <Banner tone="danger" icon="CircleAlert" text={errorMsg} /> : null}

      {inspect.isPending ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          {t("addByUrl.inspecting")}
        </Text>
      ) : null}

      {!inspected ? (
        <EmptyState icon="Link" title={t("addByUrl.hint")} />
      ) : (
        <View style={{ flex: 1, minHeight: 0, gap: 10 }}>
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
              <Text style={{ color: colors.foregroundMuted, fontSize: 12, fontFamily: MONO }}>
                {inspected.target.source}/{inspected.target.subpath === "." ? "" : inspected.target.subpath}
              </Text>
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

          <View
            style={{
              borderRadius: 9,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: colors.surface0 ?? colors.surface1,
              padding: 12,
              maxHeight: 260,
            }}
          >
            <Markdown>{inspected.body}</Markdown>
          </View>

          <View style={{ gap: 8 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("addByUrl.target")}</Text>
            <PathInput
              value={targetDir}
              onChangeText={setTargetDir}
              placeholder={t("download.targetPlaceholder")}
              disabled={add.isPending}
            />
            <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
              {quickPickDirs.map((dir) => (
                <Pressable
                  key={dir.path}
                  accessibilityRole="button"
                  onPress={() => setTargetDir(dir.path)}
                  style={{
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: colors.border,
                    backgroundColor: dir.path === targetDir ? colors.surface2 ?? colors.surface1 : colors.surface1,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                  }}
                >
                  <Text style={{ color: colors.foregroundMuted, fontSize: 11, fontFamily: MONO }}>
                    {tildify(dir.path, home)}
                    {dir.isSkillHub ? " · Skill Hub" : ""}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("download.dirName")}</Text>
            <TextInput
              value={dirName}
              onChangeText={setDirName}
              placeholder={t("download.dirNamePlaceholder")}
              placeholderTextColor={colors.foregroundMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                color: colors.foreground,
                fontSize: 13,
                borderWidth: 1,
                borderColor: isSafeDirName(dirName.trim()) ? colors.border : colors.statusDanger,
                borderRadius: 8,
                backgroundColor: colors.surface1,
                paddingHorizontal: 10,
                paddingVertical: 8,
              }}
            />
            {dirName.trim() && sanitizeDirName(dirName) !== dirName.trim() ? (
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>
                {t("download.invalidDirName")}
              </Text>
            ) : null}
            {conflict ? (
              <Banner tone="warning" icon="TriangleAlert" text={t("addByUrl.conflict")} />
            ) : null}
          </View>

          {existsPrompt ? (
            <Banner
              tone="warning"
              icon="TriangleAlert"
              text={t("download.existsBody", { path: tildify(existsPrompt, home) })}
              action={
                <Button
                  tone="danger"
                  label={t("download.confirmOverwrite")}
                  onPress={() => void submit(true)}
                />
              }
            />
          ) : null}

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button
              label={t("common.cancel")}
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
              onPress={() => void submit(false)}
            />
          </View>
        </View>
      )}
    </View>
  );
}

export type { PreviewSkillResult };
