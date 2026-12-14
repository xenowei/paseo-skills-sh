import {
  copyText,
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Text, View } from "react-native";
import {
  type AgyAutoPermission,
  type AgyDirPermission,
  type AgyPermissionMode,
  CHECK_INTERVAL_OPTIONS,
  type DeploySourceStatus,
  type DeployTarget,
  type DeployTargetStatus,
  KNOWN_DEPLOY_DIRS,
  type LanguageChoice,
  looksAbsolutePath,
  type PluginConfig,
  type TrackMode,
} from "../shared/contracts";
import {
  pullStatus,
  pullSummary,
  useAgyPermissions,
  useCheckUpdatesMutation,
  useConfigMutation,
  useDeployPull,
  useDeployScan,
  useGrantAllAgyPermissionsMutation,
  usePluginState,
  useSetAgyPermissionMutation,
} from "./data";
import { localizeDeployError, type Translate } from "./i18n";
import {
  Badge,
  Banner,
  Button,
  Chip,
  FieldLabel,
  formatFutureTime,
  formatRelativeTime,
  IconButton,
  PathInput,
  Sheet,
  TextField,
  tildify,
  useKit,
} from "./kit";
import { targetLabel, targetReaders } from "./targets";

function samePath(a: string, b: string): boolean {
  const normA = a.trim().replace(/[\\/]+$/, "") || a.trim();
  const normB = b.trim().replace(/[\\/]+$/, "") || b.trim();
  return normA === normB;
}

function sourceHint(
  t: Translate,
  isDefault: boolean,
  source: DeploySourceStatus | undefined,
  pullNote: string | null,
): string | undefined {
  const parts: string[] = [];
  if (isDefault) parts.push(t("settings.defaultBadge"));
  if (source?.exists) {
    parts.push(
      source.gitBranch !== null
        ? t("settings.gitHint", { branch: source.gitBranch, count: source.count })
        : t("settings.skillCount", { count: source.count }),
    );
  }
  if (pullNote) parts.push(pullNote);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

function targetHint(
  t: Translate,
  target: DeployTarget,
  status: DeployTargetStatus | undefined,
): string {
  const notes = [target.path];
  const readers = targetReaders(target.path);
  if (readers) notes.push(t("settings.readers", { readers }));
  if (status && !status.dir) notes.push(t("settings.notAbsolute"));
  else if (status && !status.exists) notes.push(t("settings.notCreated"));
  return notes.join(" · ");
}

function agyDirHint(
  t: Translate,
  dir: AgyDirPermission,
  overrideMode: AgyPermissionMode | undefined,
): string {
  const parts = [t(`agy.status.${dir.effectiveMode}`)];
  if (overrideMode !== undefined) {
    parts.push(t("agy.overrideShort"));
  }
  if (dir.effectiveMode !== "none" && dir.directMode !== dir.effectiveMode && dir.matchedRule) {
    parts.push(t("agy.inheritedHint", { rule: dir.matchedRule }));
  }
  if (!dir.exists) {
    parts.push(t("agy.missingDirHint"));
  }
  return parts.join(" · ");
}

function Section({
  title,
  actions,
  note,
  children,
}: {
  title: string;
  actions?: ReactNode;
  note?: string;
  children: ReactNode;
}) {
  const { colors } = useKit();
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          minHeight: 30,
          paddingHorizontal: 4,
        }}
      >
        <Text
          style={{
            flexShrink: 1,
            color: colors.foregroundMuted,
            fontSize: 13,
            fontWeight: "500",
          }}
        >
          {title}
        </Text>
        {actions ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {actions}
          </View>
        ) : null}
      </View>
      {children}
      {note ? (
        <Text
          selectable
          style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17, paddingHorizontal: 4 }}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}

export function SettingsTab() {
  const { compact, t, home } = useKit();
  const toast = useToast();
  const state = usePluginState();
  const configMutation = useConfigMutation();
  const checkUpdates = useCheckUpdatesMutation();
  const deployScan = useDeployScan(state.data?.configRevision);
  const git = useDeployPull(deployScan.data?.sources ?? []);
  const agyPerms = useAgyPermissions(state.data?.configRevision);
  const setAgyPermission = useSetAgyPermissionMutation();
  const grantAllAgy = useGrantAllAgyPermissionsMutation();

  const [addOpen, setAddOpen] = useState(false);
  const [targetEdit, setTargetEdit] = useState<{ open: boolean; target: DeployTarget | null }>({
    open: false,
    target: null,
  });
  const [skillsMpKey, setSkillsMpKey] = useState("");
  const [busyAgySource, setBusyAgySource] = useState<string | null>(null);

  const snapshot = state.data;

  // Seed the key field once state arrives; later saves keep it in step.
  useEffect(() => {
    if (snapshot) {
      setSkillsMpKey(snapshot.config.skillsmpApiKey);
    }
  }, [snapshot?.configRevision, snapshot?.config.skillsmpApiKey]);

  if (state.isLoading || !snapshot) {
    return <Loading />;
  }

  const config = snapshot.config;
  const scanData = deployScan.data;

  async function saveConfig(next: PluginConfig, showToast = false): Promise<boolean> {
    if (!snapshot) return false;
    const result = await configMutation.mutateAsync({
      revision: snapshot.configRevision,
      values: next,
    });
    if (result.status === "saved") {
      if (showToast) toast.show(t("settings.saved"), { variant: "success" });
      return true;
    }
    toast.error(t("settings.saveFailed", { error: result.error }));
    return false;
  }

  async function addTargetDir(rawPath: string, setAsDefault: boolean): Promise<boolean> {
    const trimmed = rawPath.trim();
    if (!looksAbsolutePath(trimmed)) return false;
    const nextDirs = config.targetDirs.some((dir) => samePath(dir, trimmed))
      ? config.targetDirs
      : [...config.targetDirs, trimmed];
    const nextDefault =
      setAsDefault || !config.defaultTargetDir ? trimmed : config.defaultTargetDir;
    return saveConfig({ ...config, defaultTargetDir: nextDefault, targetDirs: nextDirs }, true);
  }

  function removeTargetDir(path: string) {
    const nextDirs = config.targetDirs.filter((d) => d !== path);
    const nextDefault =
      config.defaultTargetDir === path ? nextDirs[0] ?? "" : config.defaultTargetDir;
    void saveConfig({ ...config, defaultTargetDir: nextDefault, targetDirs: nextDirs }, true);
  }

  function saveDeployTarget(target: DeployTarget): Promise<boolean> {
    const index = config.deployTargets.findIndex((item) => item.id === target.id);
    const deployTargets =
      index < 0
        ? [...config.deployTargets, target]
        : config.deployTargets.map((item) => (item.id === target.id ? target : item));
    return saveConfig({ ...config, deployTargets }, true);
  }

  async function pullAll() {
    const summary = pullSummary(t, await git.pullAll());
    if (summary.error) toast.error(summary.text);
    else toast.show(summary.text, { variant: "success" });
  }

  async function handleSetAgyMode(source: string, mode: AgyPermissionMode) {
    setBusyAgySource(source);
    try {
      await setAgyPermission.mutateAsync({ source, mode });
      toast.show(t("agy.updatedToast", { path: tildify(source, home) }), { variant: "success" });
    } catch (error) {
      toast.error(
        t("agy.updateFailed", { error: error instanceof Error ? error.message : String(error) }),
      );
    } finally {
      setBusyAgySource(null);
    }
  }

  async function handleGrantAllAgyRead() {
    try {
      await grantAllAgy.mutateAsync({ mode: "read" });
      toast.show(t("agy.grantAllDone"), { variant: "success" });
    } catch (error) {
      toast.error(
        t("agy.updateFailed", { error: error instanceof Error ? error.message : String(error) }),
      );
    }
  }

  const intervalOptions = CHECK_INTERVAL_OPTIONS.map((minutes) => ({
    label: t(`settings.interval.${minutes}`),
    value: String(minutes),
  }));

  const trackOptions: { label: string; value: TrackMode }[] = [
    { label: t("settings.trackMode.subpath"), value: "subpath" },
    { label: t("settings.trackMode.repo"), value: "repo" },
  ];

  const languageOptions: { label: string; value: LanguageChoice }[] = [
    { label: t("lang.system"), value: "system" },
    { label: t("lang.en"), value: "en" },
    { label: t("lang.zh-CN"), value: "zh-CN" },
  ];

  const agyAutoOptions: { label: string; value: AgyAutoPermission }[] = [
    { label: t("agy.auto.read"), value: "read" },
    { label: t("agy.auto.write"), value: "write" },
    { label: t("agy.auto.off"), value: "off" },
  ];

  const lastCheckedStr = formatRelativeTime(snapshot.checker.lastRunAt, t);
  const nextCheckedStr = formatFutureTime(snapshot.checker.nextRunAt, t);
  const checkHint = nextCheckedStr
    ? `${t("installed.lastCheck", { time: lastCheckedStr })} · ${t("installed.nextCheck", { time: nextCheckedStr })}`
    : t("installed.lastCheck", { time: lastCheckedStr });

  const agyState = agyPerms.data;
  const hasMissingAgyRead = Boolean(
    agyState && !agyState.error && agyState.directories.some((dir) => dir.effectiveMode === "none"),
  );
  const agyBusy = setAgyPermission.isPending || grantAllAgy.isPending;

  return (
    <View style={{ gap: 24 }}>
      {/* 1. Skill Source & Download Directories */}
      <Section
        title={t("settings.dirsSection")}
        actions={
          <>
            {git.gitSources.length > 0 ? (
              <Button
                icon="Download"
                label={git.anyPulling ? t("pull.pending") : t("pull.all")}
                disabled={git.allPulling}
                onPress={() => void pullAll()}
              />
            ) : null}
            <Button icon="Plus" label={t("common.add")} onPress={() => setAddOpen(true)} />
          </>
        }
      >
        <SettingsCard>
          {config.targetDirs.length === 0 ? (
            <SettingsRow
              label={t("settings.defaultDirLabel")}
              hint={t("settings.defaultDirHint")}
            >
              <Button icon="Plus" label={t("common.add")} onPress={() => setAddOpen(true)} />
            </SettingsRow>
          ) : (
            config.targetDirs.map((dir) => {
              const isDefault = dir === config.defaultTargetDir;
              const source = scanData?.sources.find((s) => s.path === dir);
              const pulling = source ? git.isPulling(source) : false;
              const pullRes = source ? git.resultFor(source) : undefined;
              const rowError =
                source && !source.dir
                  ? t("settings.notAbsolute")
                  : source && !source.exists
                    ? t("settings.notFound")
                    : pullRes && !pullRes.ok
                      ? localizeDeployError(t, pullRes.message)
                      : null;

              return (
                <SettingsRow
                  key={dir}
                  label={tildify(dir, home)}
                  hint={sourceHint(t, isDefault, source, pullStatus(t, pulling, pullRes))}
                  error={rowError}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    {source?.gitRoot != null ? (
                      <IconButton
                        icon={pulling ? "LoaderCircle" : "Download"}
                        label={t("settings.pullSource", { path: dir })}
                        disabled={pulling}
                        onPress={() => void git.pull(source)}
                      />
                    ) : null}
                    {isDefault ? (
                      <Badge tone="success" icon="CheckCircle2" label={t("settings.defaultBadge")} />
                    ) : (
                      <Button
                        label={t("settings.setDefault")}
                        disabled={configMutation.isPending}
                        onPress={() =>
                          void saveConfig({ ...config, defaultTargetDir: dir }, true)
                        }
                      />
                    )}
                    <IconButton
                      icon="Trash2"
                      label={t("common.remove")}
                      disabled={configMutation.isPending}
                      onPress={() => removeTargetDir(dir)}
                    />
                  </View>
                </SettingsRow>
              );
            })
          )}
        </SettingsCard>
      </Section>

      {/* 2. Antigravity (agy) Directory Permissions */}
      <Section
        title={t("agy.section")}
        actions={
          config.agyAutoPermission === "off" && hasMissingAgyRead ? (
            <Button
              icon="ShieldCheck"
              label={t("agy.grantAllRead")}
              disabled={agyBusy}
              onPress={() => void handleGrantAllAgyRead()}
            />
          ) : undefined
        }
        note={t("agy.guideNote", {
          path: agyState?.settingsPath ?? "~/.gemini/antigravity-cli/settings.json",
        })}
      >
        {agyState?.error ? (
          <Banner
            tone="danger"
            icon="CircleAlert"
            text={t("agy.readError", {
              path: agyState.settingsPath,
              error: agyState.error,
            })}
            action={<Button label={t("common.retry")} onPress={() => void agyPerms.refetch()} />}
          />
        ) : null}

        <SettingsCard>
          <SettingsSelect
            key="agy-auto"
            label={t("agy.autoLabel")}
            hint={t("agy.autoHint")}
            value={config.agyAutoPermission}
            options={agyAutoOptions}
            disabled={configMutation.isPending || agyBusy}
            onValueChange={(nextVal) => {
              if (nextVal === "read" || nextVal === "write" || nextVal === "off") {
                void saveConfig(
                  { ...config, agyAutoPermission: nextVal, agyDirOverrides: {} },
                  true,
                );
              }
            }}
          />

          {!agyState?.error
            ? config.targetDirs.length === 0 || !agyState || agyState.directories.length === 0
              ? <SettingsRow key="agy-empty" label={t("agy.emptySources")} />
              : agyState.directories.map((dir) => {
                  const ruleToShow =
                    dir.directMode === "write" ? dir.writeRule : dir.readRule;
                  const overrideMode =
                    config.agyAutoPermission !== "off"
                      ? config.agyDirOverrides[dir.source]
                      : undefined;

                  return (
                    <SettingsRow
                      key={dir.source}
                      label={tildify(dir.source, home)}
                      hint={agyDirHint(t, dir, overrideMode)}
                      error={
                        dir.blockedBy
                          ? t("agy.blockedWarning", {
                              list: dir.blockedBy.list,
                              rule: dir.blockedBy.rule,
                            })
                          : null
                      }
                    >
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "flex-end",
                          flexWrap: "wrap",
                          gap: 6,
                        }}
                      >
                        {(["none", "read", "write"] as const).map((mode) => (
                          <Chip
                            key={mode}
                            label={t(`agy.mode.${mode}`)}
                            active={dir.directMode === mode}
                            disabled={agyBusy || busyAgySource === dir.source || !dir.rulePath}
                            onPress={() => {
                              if (dir.directMode === mode) return;
                              void handleSetAgyMode(dir.source, mode);
                            }}
                          />
                        ))}
                        {ruleToShow ? (
                          <IconButton
                            icon="Copy"
                            label={t("agy.copyRule")}
                            onPress={() => {
                              void copyText(ruleToShow)
                                .then(() => toast.show(t("common.copied"), { variant: "success" }))
                                .catch(() => toast.error(t("common.copyFailed")));
                            }}
                          />
                        ) : null}
                      </View>
                    </SettingsRow>
                  );
                })
            : null}
        </SettingsCard>
      </Section>

      {/* 3. Agent Target Directories */}
      <Section
        title={t("settings.deployTargetsSection")}
        actions={
          <Button
            icon="Plus"
            label={t("common.add")}
            onPress={() => setTargetEdit({ open: true, target: null })}
          />
        }
        note={t("settings.deployTargetsNote")}
      >
        <SettingsCard>
          {config.deployTargets.length === 0 ? (
            <SettingsRow
              label={t("settings.deployTargetsEmpty")}
              hint={t("settings.deployTargetsEmptyHint")}
            />
          ) : (
            config.deployTargets.map((target) => {
              const targetStatus = scanData?.targets.find((item) => item.id === target.id);
              return (
                <SettingsRow
                  key={target.id}
                  label={targetLabel(t, target)}
                  hint={targetHint(t, target, targetStatus)}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                    <IconButton
                      icon="Pencil"
                      label={t("settings.editTarget", { name: targetLabel(t, target) })}
                      disabled={configMutation.isPending}
                      onPress={() => setTargetEdit({ open: true, target })}
                    />
                    <IconButton
                      icon="Trash2"
                      label={t("common.remove")}
                      disabled={configMutation.isPending}
                      onPress={() =>
                        void saveConfig(
                          {
                            ...config,
                            deployTargets: config.deployTargets.filter(
                              (item) => item.id !== target.id,
                            ),
                          },
                          true,
                        )
                      }
                    />
                  </View>
                </SettingsRow>
              );
            })
          )}
        </SettingsCard>
      </Section>

      {/* 4. Scheduled Update Checks */}
      <Section title={t("settings.scheduleSection")}>
        <SettingsCard>
          <SettingsSelect
            label={t("settings.intervalLabel")}
            hint={t("settings.intervalHint")}
            value={String(config.checkIntervalMinutes)}
            options={intervalOptions}
            disabled={configMutation.isPending}
            onValueChange={(nextVal) => {
              const minutes = Number(nextVal);
              if (Number.isFinite(minutes)) {
                void saveConfig({ ...config, checkIntervalMinutes: minutes }, true);
              }
            }}
          />

          <SettingsSwitch
            label={t("settings.autoPullLabel")}
            hint={t("settings.autoPullHint")}
            value={config.autoPull}
            disabled={configMutation.isPending}
            onValueChange={(autoPull) => void saveConfig({ ...config, autoPull }, true)}
          />

          <SettingsSelect
            label={t("settings.trackModeLabel")}
            hint={t("settings.trackModeHint")}
            value={config.trackMode}
            options={trackOptions}
            disabled={configMutation.isPending}
            onValueChange={(trackMode) => void saveConfig({ ...config, trackMode }, true)}
          />

          <SettingsSwitch
            label={t("settings.notifyLabel")}
            hint={t("settings.notifyHint")}
            value={config.notifyOnUpdate}
            disabled={configMutation.isPending}
            onValueChange={(notifyOnUpdate) =>
              void saveConfig({ ...config, notifyOnUpdate }, true)
            }
          />

          <SettingsRow
            label={t("settings.skillsMpLabel")}
            hint={t("settings.skillsMpHint")}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "flex-end",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              <TextField
                value={skillsMpKey}
                onChangeText={setSkillsMpKey}
                placeholder={t("settings.skillsMpPlaceholder")}
                secureTextEntry
                disabled={configMutation.isPending}
                size="sm"
                surface="field"
                style={{ width: compact ? 180 : 210 }}
              />
              <Button
                icon="KeyRound"
                label={t("settings.skillsMpSave")}
                disabled={configMutation.isPending || skillsMpKey.trim() === config.skillsmpApiKey}
                onPress={() => {
                  void saveConfig({ ...config, skillsmpApiKey: skillsMpKey.trim() }, true);
                }}
              />
              {config.skillsmpApiKey ? (
                <IconButton
                  icon="Trash2"
                  label={t("settings.skillsMpClear")}
                  disabled={configMutation.isPending}
                  onPress={() => {
                    setSkillsMpKey("");
                    void saveConfig({ ...config, skillsmpApiKey: "" }, false).then((ok) => {
                      if (ok) toast.show(t("settings.skillsMpCleared"), { variant: "success" });
                    });
                  }}
                />
              ) : null}
            </View>
          </SettingsRow>

          <SettingsAction
            label={t("settings.checkNowLabel")}
            hint={checkHint}
            actionLabel={
              snapshot.checker.checking || checkUpdates.isPending
                ? t("installed.checking")
                : t("settings.checkNowAction")
            }
            disabled={
              snapshot.checker.checking ||
              checkUpdates.isPending ||
              snapshot.installed.length === 0
            }
            onPress={() => {
              void checkUpdates
                .mutateAsync({})
                .then((res) => {
                  toast.show(
                    t("installed.checkDone", {
                      checked: res.checked,
                      updates: res.updatesAvailable,
                      pulled: res.autoUpdated,
                    }),
                    { variant: res.updatesAvailable > 0 ? "info" : "success" },
                  );
                })
                .catch((err) => {
                  toast.error(err instanceof Error ? err.message : String(err));
                });
            }}
          />
        </SettingsCard>
      </Section>

      {/* 5. General */}
      <Section title={t("settings.generalSection")}>
        <SettingsCard>
          <SettingsSelect
            label={t("settings.languageLabel")}
            value={config.language}
            options={languageOptions}
            disabled={configMutation.isPending}
            onValueChange={(language) => void saveConfig({ ...config, language }, true)}
          />
          <SettingsRow label={t("settings.storageLabel")} hint={snapshot.configPath} />
        </SettingsCard>
      </Section>

      {addOpen ? (
        <AddDirModal
          pending={configMutation.isPending}
          onClose={() => setAddOpen(false)}
          onAdd={async (path, setDefault) => {
            const ok = await addTargetDir(path, setDefault);
            if (ok) setAddOpen(false);
          }}
        />
      ) : null}

      {targetEdit.open ? (
        <TargetModal
          target={targetEdit.target}
          targets={config.deployTargets}
          pending={configMutation.isPending}
          onClose={() => setTargetEdit({ open: false, target: null })}
          onSave={async (target) => {
            const ok = await saveDeployTarget(target);
            if (ok) setTargetEdit({ open: false, target: null });
          }}
        />
      ) : null}
    </View>
  );
}

function AddDirModal({
  pending,
  onClose,
  onAdd,
}: {
  pending: boolean;
  onClose(): void;
  onAdd(path: string, setAsDefault: boolean): Promise<void>;
}) {
  const { colors, t } = useKit();
  const [path, setPath] = useState("");
  const [setDefault, setSetDefault] = useState(true);
  const [error, setError] = useState<string | null>(null);

  function submit() {
    if (!looksAbsolutePath(path)) {
      setError(t("download.invalidTarget"));
      return;
    }
    setError(null);
    void onAdd(path, setDefault);
  }

  return (
    <Sheet title={t("settings.dirsSection")} icon="FolderPlus" open onClose={onClose}>
      <View style={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <FieldLabel>{t("download.targetDir")}</FieldLabel>
          <PathInput
            value={path}
            onChangeText={(next) => {
              setPath(next);
              setError(null);
            }}
            placeholder={t("settings.addDirPlaceholder")}
            disabled={pending}
          />
          {error ? <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{error}</Text> : null}
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Chip
            label={t("settings.setDefault")}
            active={setDefault}
            onPress={() => setSetDefault((v) => !v)}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button label={t("common.cancel")} disabled={pending} onPress={onClose} />
            <Button
              icon="Plus"
              tone="primary"
              label={t("common.add")}
              disabled={pending || !path.trim()}
              onPress={submit}
            />
          </View>
        </View>
      </View>
    </Sheet>
  );
}

function TargetModal({
  target,
  targets,
  pending,
  onClose,
  onSave,
}: {
  target: DeployTarget | null;
  targets: readonly DeployTarget[];
  pending: boolean;
  onClose(): void;
  onSave(target: DeployTarget): Promise<void>;
}) {
  const { colors, t } = useKit();
  const [name, setName] = useState(target?.name ?? "");
  const [path, setPath] = useState(target?.path ?? "");
  const [error, setError] = useState<string | null>(null);

  const others = targets.filter((item) => item.id !== target?.id);
  const suggestions = KNOWN_DEPLOY_DIRS.filter(
    (dir) => !others.some((item) => samePath(item.path, dir.path)),
  );

  function submit() {
    const nextPath = path.trim();
    if (!looksAbsolutePath(nextPath)) {
      setError(t("download.invalidTarget"));
      return;
    }
    if (others.some((item) => samePath(item.path, nextPath))) {
      setError(t("dialog.duplicateTarget"));
      return;
    }
    setError(null);
    void onSave({
      id: target?.id ?? `t-${Date.now().toString(36)}`,
      name: name.trim(),
      path: nextPath,
    });
  }

  return (
    <Sheet
      title={
        target
          ? t("dialog.editTarget", { name: targetLabel(t, target) })
          : t("dialog.addTarget")
      }
      icon="Bot"
      open
      onClose={onClose}
    >
      <View style={{ gap: 14 }}>
        <View style={{ gap: 6 }}>
          <FieldLabel>{t("dialog.directory")}</FieldLabel>
          <PathInput
            value={path}
            onChangeText={(next) => {
              setPath(next);
              setError(null);
            }}
            placeholder="~/.agents/skills"
            disabled={pending}
          />
        </View>

        {suggestions.length > 0 ? (
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{t("dialog.known")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {suggestions.map((dir) => (
                <Chip
                  key={dir.path}
                  label={`${dir.name || t("target.shared")} · ${dir.path}`}
                  active={samePath(path, dir.path)}
                  onPress={() => {
                    setPath(dir.path);
                    setError(null);
                  }}
                />
              ))}
            </View>
          </View>
        ) : null}

        <View style={{ gap: 6 }}>
          <FieldLabel>{t("dialog.nameOptional")}</FieldLabel>
          <TextField
            surface="field"
            size="md"
            value={name}
            onChangeText={setName}
            disabled={pending}
            placeholder={targetLabel(t, { name: "", path })}
          />
        </View>

        {error ? <Text style={{ color: colors.statusDanger, fontSize: 12 }}>{error}</Text> : null}

        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>
          {t("dialog.autoCreate")}
        </Text>

        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <Button label={t("common.cancel")} disabled={pending} onPress={onClose} />
          <Button
            tone="primary"
            label={t("common.save")}
            disabled={pending || !path.trim()}
            onPress={submit}
          />
        </View>
      </View>
    </Sheet>
  );
}
