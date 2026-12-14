import type { PluginClientContext } from "@getpaseo/plugin/client";
import { SkillsShSidebarItem } from "./client/SidebarItem";
import { SkillsShScreen, SkillsShSettingsScreen } from "./client/SkillsShScreen";

export default function contribute(client: PluginClientContext) {
  client.addScreen({
    id: "main",
    title: "Skill Lib",
    Component: SkillsShScreen,
  });

  client.addSidebarHeaderItem({
    id: "main",
    title: "Skill Lib",
    Component: SkillsShSidebarItem,
  });

  client.addSettingsScreen({
    id: "settings",
    title: "Skill Lib",
    icon: "Store",
    Component: SkillsShSettingsScreen,
  });

  client.addCommandCenterItem({
    id: "open",
    title: "Skill Lib",
    icon: "Store",
    context: "global",
    keywords: [
      "skills",
      "skill library",
      "skills.sh",
      "skillsmp",
      "skill",
      "download",
      "github",
      "update",
      "deploy",
      "symlink",
      "hub",
      "antigravity",
      "permissions",
      "技能",
      "分发",
      "软链接",
      "权限",
    ],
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
