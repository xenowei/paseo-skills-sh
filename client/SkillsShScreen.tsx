import type { PluginScreenProps, PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useDeployScan, usePluginState } from "./data";
import { AddByUrlTab } from "./AddByUrlTab";
import { DeployTab } from "./DeployTab";
import { DiscoverTab } from "./DiscoverTab";
import { type MessageKey } from "./i18n";
import { InstalledTab } from "./InstalledTab";
import { KitProvider, useKit } from "./kit";
import { SettingsTab } from "./SettingsTab";

type Tab = "discover" | "add" | "installed" | "deploy" | "settings";

const TABS: { id: Tab; label: MessageKey; icon: string }[] = [
  { id: "discover", label: "tab.discover", icon: "Search" },
  { id: "add", label: "tab.add", icon: "Link" },
  { id: "installed", label: "tab.installed", icon: "Download" },
  { id: "deploy", label: "tab.deploy", icon: "Blocks" },
  { id: "settings", label: "tab.settings", icon: "Settings" },
];

function resolveTab(raw?: string): Tab {
  if (
    raw === "installed" ||
    raw === "deploy" ||
    raw === "settings" ||
    raw === "discover" ||
    raw === "add"
  ) {
    return raw;
  }
  return "discover";
}

export function SkillsShScreen({ theme, layout, params }: PluginScreenProps) {
  const [tab, setTab] = useState<Tab>(() => resolveTab(params.tab));
  const pad = layout.compact ? 12 : 20;

  useEffect(() => {
    if (params.tab) {
      setTab(resolveTab(params.tab));
    }
  }, [params.tab]);

  return (
    <KitProvider theme={theme} compact={layout.compact}>
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0, padding: pad, gap: 12 }}>
        <Tabs value={tab} onChange={setTab} />
        {tab === "discover" ? (
          <DiscoverTab />
        ) : tab === "add" ? (
          <AddByUrlTab />
        ) : tab === "installed" ? (
          <InstalledTab />
        ) : tab === "deploy" ? (
          <DeployTab onOpenSettings={() => setTab("settings")} />
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: pad }}>
            <View style={{ width: "100%", maxWidth: 760, alignSelf: "center" }}>
              <SettingsTab />
            </View>
          </ScrollView>
        )}
      </View>
    </KitProvider>
  );
}

export function SkillsShSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  return (
    <KitProvider theme={theme} compact={layout.compact}>
      <SettingsTab />
    </KitProvider>
  );
}

function Tabs({ value, onChange }: { value: Tab; onChange(tab: Tab): void }) {
  const { colors, t } = useKit();
  const state = usePluginState();
  const deployScan = useDeployScan(state.data?.configRevision);
  const installed = state.data?.installed ?? [];
  const pendingCount = installed.filter((s) => s.updateStatus === "update_available").length;
  const brokenCount = deployScan.data?.broken.length ?? 0;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, alignSelf: "flex-start" }}
    >
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: "row",
          alignSelf: "flex-start",
          padding: 2,
          gap: 2,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        {TABS.map((item) => {
          const active = item.id === value;
          const color = active ? colors.foreground : colors.foregroundMuted;
          const badgeCount =
            item.id === "installed"
              ? pendingCount > 0
                ? pendingCount
                : installed.length
              : item.id === "deploy"
                ? brokenCount
                : 0;
          const badgeHighlight =
            (item.id === "installed" && pendingCount > 0) ||
            (item.id === "deploy" && brokenCount > 0);

          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => onChange(item.id)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                height: 30,
                paddingHorizontal: 12,
                borderRadius: 6,
                backgroundColor: active ? colors.surface2 : "transparent",
              }}
            >
              <Icon name={item.icon} size={14} color={color} />
              <Text style={{ color, fontSize: 13, fontWeight: active ? "600" : "500" }}>
                {t(item.label)}
              </Text>
              {badgeCount > 0 ? (
                <View
                  style={{
                    minWidth: 18,
                    height: 18,
                    borderRadius: 9,
                    paddingHorizontal: 5,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: badgeHighlight ? colors.statusWarning : colors.surface0,
                    borderWidth: badgeHighlight ? 0 : 1,
                    borderColor: colors.border,
                  }}
                >
                  <Text
                    style={{
                      color: badgeHighlight ? colors.accentForeground : colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    {badgeCount}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}
