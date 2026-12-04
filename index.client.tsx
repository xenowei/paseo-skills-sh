import type { PluginClientContext } from "@getpaseo/plugin/client";
import { SkillsShSidebarItem } from "./client/SidebarItem";
import { SkillsShScreen, SkillsShSettingsScreen } from "./client/SkillsShScreen";

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "main",
    title: "Skills.sh",
    Component: SkillsShScreen,
  });

  client.addSidebarHeaderItem({
    id: "main",
    title: "Skills.sh",
    Component: SkillsShSidebarItem,
  });

  client.addSettingsScreen({
    id: "settings",
    title: "Skills.sh",
    icon: "Store",
    Component: SkillsShSettingsScreen,
  });

  client.addCommandCenterItem({
    id: "open",
    title: "Skills.sh",
    icon: "Store",
    context: "global",
    keywords: ["skills", "skills.sh", "skill", "download", "github", "update", "技能"],
    onSelect({ openScreen }) {
      openScreen({ screenId: "main" });
    },
  });

  client.onNotificationOpen(({ event, openScreen }) => {
    const tab = typeof event.data?.tab === "string" ? event.data.tab : "installed";
    openScreen({ screenId: "main", params: { tab } });
  });

  return () => {};
}
