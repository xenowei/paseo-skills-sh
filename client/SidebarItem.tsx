import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { usePluginState, usePluginStateSync } from "./data";

export function SkillsShSidebarItem({
  theme,
  currentScreen,
  openScreen,
}: PluginSidebarItemProps) {
  usePluginStateSync();
  const state = usePluginState();
  const pendingCount = (state.data?.installed ?? []).filter(
    (item) => item.updateStatus === "update_available",
  ).length;

  return (
    <SidebarRow
      icon="Store"
      label="Skill Library"
      active={currentScreen?.screenId === "main"}
      onPress={() => openScreen({ screenId: "main" })}
      trailing={
        pendingCount > 0 ? (
          <View
            style={{
              minWidth: 18,
              height: 18,
              borderRadius: 9,
              paddingHorizontal: 5,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: theme.colors.statusWarning,
            }}
          >
            <Text
              style={{
                color: theme.colors.accentForeground,
                fontSize: 11,
                fontWeight: "600",
              }}
            >
              {pendingCount}
            </Text>
          </View>
        ) : undefined
      }
    />
  );
}
