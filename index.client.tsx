import type { PluginClientContext } from "@getpaseo/plugin/client";
import { SkillsShSidebarItem } from "./client/SidebarItem";
import { SkillsShScreen, SkillsShSettingsScreen } from "./client/SkillsShScreen";

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "main",
    title: "Skill Library",
    Component: SkillsShScreen,
  });

  client.addSidebarHeaderItem({
    id: "main",
    title: "Skill Library",
    Component: SkillsShSidebarItem,
  });

  client.addSettingsScreen({
    id: "settings",
    title: "Skill Library",
    icon: "Store",
    Component: SkillsShSettingsScreen,
  });

  client.addCommandCenterItem({
    id: "open",
    title: "Skill Library",
    icon: "Store",
    context: "global",
    keywords: ["skills", "skill library", "skills.sh", "skillsmp", "skill", "download", "github", "update", "技能"],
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
