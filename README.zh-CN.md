# Skill Lib for Paseo

[English](README.md)

一个 [Paseo](https://paseo.sh) 插件：在 [skills.sh](https://skills.sh) 与 [SkillsMP](https://skillsmp.com) 中查找 Skill，下载到你指定的宿主机目录并记录完整 Git 来源，支持直接粘贴 GitHub 地址添加、内置跨 Agent 软链接分发矩阵（已整合 Skill Hub）、管理 Antigravity (`agy`) 来源目录权限，以及定时检查上游更新。

## 功能

- **两个目录，一个搜索框**：搜索 `https://skills.sh/api/search`，浏览其热门榜与历史榜，并可切换到 SkillsMP。结果会标明来源；SkillsMP 显示仓库星标而非安装量，并标记疑似转载的目录。
- **按 GitHub 地址添加**：粘贴仓库、目录或 `SKILL.md` 地址，例如 `https://github.com/owner/repo/tree/feature-branch/skills/name`。插件会固定地址中的分支与子路径，更新检查据此跟踪该分支——包括分支名本身含斜杠的情况；支持解析多行 YAML `description` 并在内嵌滚动区展示去除前置 YAML 块的整洁 Markdown 预览。
- **内置软链接分发矩阵（整合 Skill Hub）**：递归扫描已配置来源目录中的 `SKILL.md` 文件夹（支持嵌套子 Skill，自动跳过隐藏目录、`node_modules` 与软链接），在矩阵视图中向各个 Agent 目标目录（`~/.agents/skills`、`~/.claude/skills`、`~/.gemini/config/skills`、OpenCode、Copilot、Pi、Oh My Pi 或自定义目录）一键创建或移除目录软链接（Windows 为目录联接）。绝不覆盖冲突路径，支持批量部署与失效链接集中清理，并支持对 Git 来源仓库执行安全的 fast-forward 拉取（`git pull --ff-only`）。
- **Antigravity (`agy` v1.5.29+) 目录自动授权与实时放行**：在插件启动、增删来源目录、下载 Skill 及分发部署时自动将白名单规则同步写入 `~/.gemini/antigravity-cli/settings.json`（支持 `自动只读` 默认 / `自动读写` / `仅手动`，保留无关字段与单目录手动覆写），并通过 `agent.permission.before` 权限钩子对 Paseo 中已运行的 `antigravity` 会话实时自动放行已授权目录的访问，无需新建 `agy` 会话（遵循 `deny` / `ask` 优先级与规范 `realpath` 防软链接逃逸校验）；每行保留一键复制按钮，可按需粘贴到外部客户端 `Shared` 作用域。
- **记录 Git 来源**：每个已下载 Skill 都在 `~/.config/paseo-skills-sh/` 中记录 `source`、`branch`、`subpath`、`commitSha`、`treeSha` 与 `localDir`。
- **定时检查更新与自动拉取**：通过 `git ls-remote` 定期检查上游（不受 GitHub REST API 限流影响），仅在跟踪分支变化时克隆，并比较子路径 Git tree SHA 避免 monorepo 误报；支持待更新角标、Paseo 通知、一键更新与可选自动拉取。
- **跨平台、自动跟随系统语言的中英双语体验**：基于统一的 React Native 原语与 Paseo 原生设置组件，兼容桌面、网页、iOS 与 Android；界面默认「跟随 Paseo」（按 Paseo/系统语言自动切换简体中文与英文，也可在设置中手动选择），同时提供配套的多语言清单与商店介绍（`paseo-plugin.json` + `OVERVIEW.zh-CN.md`）。

## 界面截图

| 发现与搜索 | 已下载与更新 | 设置 |
| --- | --- | --- |
| ![发现](assets/discover.png) | ![已下载](assets/installed.png) | ![设置](assets/settings.png) |

## 前置要求

- Paseo `>=0.18.2`，且已启用插件（`设置 -> 插件 -> 启用插件`）。
- Paseo 宿主机已安装 `git`。

## SkillsMP 配额

SkillsMP 的公开接口不接受无关键词请求，因此该来源只提供搜索框。匿名使用每天限 50 次；在设置中填入 `sk_live_` 开头的 API Key 可提高至账户套餐额度。Key 保存在本插件本地配置文件（`~/.config/paseo-skills-sh/config.json`），只会发往 `https://skillsmp.com`。

## 安装

直接从 GitHub 安装：

```bash
paseo plugin add git:xenowei/paseo-skills-sh
```

或从 Paseo 插件库安装（上架后可用）：

```bash
paseo plugin add xenowei/skills-sh
```

## 开发与测试

```bash
npm install
npm run typecheck
npm test
```

若想在已安装的正式版旁边试用工作副本，可用独立运行时 ID 安装：

```bash
paseo plugin add . --id skills-sh-dev
```

## 关于命名

插件对外名为 **Skill Lib**，但注册表 ID、包名与配置目录仍沿用 `skills-sh`。修改 ID 会使既有安装、跟踪记录与设置全部脱钩。

## 致谢

- 本插件内置的软链接分发矩阵、递归 `SKILL.md` 发现、失效链接清理与安全的 Git fast-forward 拉取功能，基于 **Lan Yuzhou** 开发的 [**Skill Hub for Paseo (`paseo-skill-hub`)**](https://github.com/LucasLan666666/paseo-skill-hub)（MIT 许可证）整合与适配。完整第三方版权声明与 MIT 许可证文本见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 许可证

[MIT](LICENSE) — 第三方 MIT 版权声明与许可文本见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
