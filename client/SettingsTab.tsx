import {
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { TextInput } from "@getpaseo/plugin/client/ui";
import {
  CHECK_INTERVAL_OPTIONS,
  type LanguageChoice,
  type PluginConfig,
  type TrackMode,
} from "../shared/contracts";
import { useCheckUpdatesMutation, useConfigMutation, usePluginState } from "./data";
import {
  Badge,
  Banner,
  Button,
  formatFutureTime,
  formatRelativeTime,
  IconButton,
  PathInput,
  Sheet,
  tildify,
  useKit,
} from "./kit";

function looksAbsolutePath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return (
    trimmed === "~" ||
    /^~[\\/]/.test(trimmed) ||
    trimmed.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(trimmed)
  );
}

function SectionHeader({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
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
          minHeight: 32,
          paddingLeft: 4,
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
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{actions}</View>
        ) : null}
      </View>
      {children}
    </View>
  );
}

export function SettingsTab() {
  const { colors, t, home } = useKit();
  const toast = useToast();
  const state = usePluginState();
  const configMutation = useConfigMutation();
  const checkUpdates = useCheckUpdatesMutation();

  const [addOpen, setAddOpen] = useState(false);
  const [skillsMpKey, setSkillsMpKey] = useState("");

  const snapshot = state.data;
  if (state.isLoading || !snapshot) {
    return <Loading />;
  }

  const config = snapshot.config;
  const hubSet = new Set(snapshot.skillHubSources);

  // Seed the key field once state arrives; later saves keep it in step.
  useEffect(() => {
    setSkillsMpKey(snapshot.config.skillsmpApiKey);
  }, [snapshot.configRevision, snapshot.config.skillsmpApiKey]);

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
    const nextDirs = config.targetDirs.includes(trimmed)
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

  const lastCheckedStr = formatRelativeTime(snapshot.checker.lastRunAt, t);
  const nextCheckedStr = formatFutureTime(snapshot.checker.nextRunAt, t);
  const checkHint = nextCheckedStr
    ? `${t("installed.lastCheck", { time: lastCheckedStr })} · ${t("installed.nextCheck", { time: nextCheckedStr })}`
    : t("installed.lastCheck", { time: lastCheckedStr });

  return (
    <View style={{ gap: 22 }}>
      <SectionHeader
        title={t("settings.dirsSection")}
        actions={
          <Button icon="Plus" label={t("common.add")} onPress={() => setAddOpen(true)} />
        }
      >
        {snapshot.skillHubSources.length > 0 &&
        snapshot.skillHubSources.some((s) => s !== config.defaultTargetDir) ? (
          <Banner
            tone="info"
            icon="Blocks"
            text={`${t("settings.skillHubLabel")}: ${snapshot.skillHubSources.map((s) => tildify(s, home)).join(", ")}`}
            action={
              <Button
                icon="Check"
                label={t("settings.useDefault")}
                onPress={() => void addTargetDir(snapshot.skillHubSources[0], true)}
              />
            }
          />
        ) : null}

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
              const isHub = hubSet.has(dir);
              const hints = [
                isDefault ? t("settings.defaultBadge") : null,
                isHub ? t("download.skillHubDetected") : null,
              ].filter((v): v is string => Boolean(v));

              return (
                <SettingsRow
                  key={dir}
                  label={tildify(dir, home)}
                  hint={hints.length > 0 ? hints.join(" · ") : undefined}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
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
                      color={undefined}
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
      </SectionHeader>

      <SettingsSection title={t("settings.scheduleSection")}>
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

          <View style={{ gap: 8 }}>
            <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
              {t("settings.skillsMpLabel")}
            </Text>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}>
              {t("settings.skillsMpHint")}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <TextInput
                value={skillsMpKey}
                onChangeText={setSkillsMpKey}
                placeholder={t("settings.skillsMpPlaceholder")}
                placeholderTextColor={colors.foregroundMuted}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                editable={!configMutation.isPending}
                style={{
                  flex: 1,
                  color: colors.foreground,
                  fontSize: 13,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: 8,
                  backgroundColor: colors.surface1,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                }}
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
                <Button
                  icon="Trash2"
                  label={t("settings.skillsMpCleared")}
                  disabled={configMutation.isPending}
                  onPress={() => {
                    setSkillsMpKey("");
                    void saveConfig({ ...config, skillsmpApiKey: "" }, true);
                  }}
                />
              ) : null}
            </View>
          </View>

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
      </SettingsSection>

      <SettingsSection title={t("settings.generalSection")}>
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
      </SettingsSection>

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
          <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>
            {t("download.targetDir")}
          </Text>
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

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Button
            icon={setDefault ? "Check" : undefined}
            tone={setDefault ? "primary" : "default"}
            label={t("settings.setDefault")}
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
