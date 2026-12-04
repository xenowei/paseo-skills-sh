# Skills.sh Paseo 插件

[English README](README.md)

一个用于 [Paseo](https://paseo.sh) 的插件，支持在侧边栏直接搜索 [skills.sh](https://skills.sh)、将选中的 Skill 下载到宿主机自定义目录并记录源仓库、子路径与 commit SHA，同时在服务端定时检查上游仓库更新，可与 [Skill Hub](https://github.com/LucasLan666666/paseo-skill-hub) 无缝配合使用。

## 功能特性

- **侧边栏搜索与发现**：在 Paseo 侧边栏直接调用 `https://skills.sh/api/search` 搜索，浏览 Trending / All-Time 榜单，查看安装量与来源 GitHub 仓库（`owner/repo`），并支持下载前预览 `SKILL.md`。
- **自定义下载目录与 Skill Hub 联动**：只读读取 Skill Hub 配置的来源目录（`~/.config/paseo-skill-hub/config.json`）作为快捷目标；下载时自动剥离 `.git` 并校验 `SKILL.md`，覆盖更新采用同盘暂存 + 原子替换，保留 Skill Hub 已建立的各 Agent 软链接。
- **Git 元数据追踪**：在 `~/.config/paseo-skills-sh/` 持久化记录每个 Skill 的源仓库、分支、子路径、`commitSha`、`treeSha` 与本地目录。
- **定时检查更新与可选自动拉取**：插件 server 端按设定间隔先执行 `git ls-remote` 轻量检测（不依赖 GitHub REST API 配额），仅在上游有新提交时浅克隆校验；默认按子路径 `treeSha` 精准比对，支持侧边栏待更新角标、Paseo 系统通知、手动单条/一键更新及可选自动拉取。
- **跨平台与中英双语**：遵循 Paseo React Native 跨平台组件规范，内置英文与简体中文界面。

## 界面预览

| 发现搜索 | 已下载与更新追踪 | 设置 |
| --- | --- | --- |
| ![发现搜索](assets/discover.png) | ![已下载](assets/installed.png) | ![设置](assets/settings.png) |

## 运行前提

- Paseo `>=0.18.2`，且已在 **Settings -> Plugins** 中启用插件。
- Paseo daemon 宿主机已安装 `git`。

## 安装

直接从 GitHub 仓库安装：

```bash
paseo plugin add git:xenowei/paseo-skills-sh
```

上架 Paseo 官方插件库后，也可使用简短名称安装：

```bash
paseo plugin add xenowei/skills-sh
```

## 本地开发与测试

```bash
npm install
npm run typecheck
npm test
```

## 开源协议

[MIT](LICENSE)
