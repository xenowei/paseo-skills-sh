# Skill Library for Paseo

[English](README.md)

一个 [Paseo](https://paseo.sh) 插件：在 [skills.sh](https://skills.sh) 与 [SkillsMP](https://skillsmp.com) 中查找 Skill，下载到你指定的宿主机目录并记录完整 Git 来源，支持直接粘贴 GitHub 地址添加，以及定时检查上游更新。可与 [Skill Hub](https://github.com/LucasLan666666/paseo-skill-hub) 无缝配合。

## 功能

- **两个目录，一个搜索框**：搜索 `https://skills.sh/api/search`，浏览其热门榜与历史榜，并可切换到 SkillsMP。结果会标明来源；SkillsMP 显示仓库星标而非安装量，并标记疑似转载的目录。
- **按 GitHub 地址添加**：粘贴仓库、目录或 `SKILL.md` 地址，例如 `https://github.com/owner/repo/tree/feature-branch/skills/name`。插件会固定地址中的分支与子路径，更新检查据此跟踪该分支——包括分支名本身含斜杠的情况。
- **自定义目标目录与 Skill Hub 集成**：自动只读读取 Skill Hub 配置的来源目录（`~/.config/paseo-skill-hub/config.json`）作为快捷目标，去除 `.git` 元数据，校验 `SKILL.md`，并通过原子目录替换保留 Skill Hub 软链接。
- **记录 Git 来源**：每个已下载 Skill 都在 `~/.config/paseo-skills-sh/` 中记录 `source`、`branch`、`subpath`、`commitSha`、`treeSha` 与 `localDir`。
- **定时检查更新与自动拉取**：通过 `git ls-remote` 定期检查上游（不受 GitHub REST API 限流影响），仅在跟踪分支变化时克隆，并比较子路径 Git tree SHA 避免 monorepo 误报；支持待更新角标、Paseo 通知、一键更新与可选自动拉取。
- **失败原因可操作**：当目录条目对应的上游仓库已迁移或删除技能时，插件会指出具体仓库并建议换一个来源，而不是静默失败。
- **跨平台、中英双语**：基于 React Native 原语与 Paseo UI 组件，支持桌面、网页、iOS 与 Android，界面提供英文与简体中文。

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

插件对外名为 **Skill Library**，但注册表 ID、包名与配置目录仍沿用 `skills-sh`。修改 ID 会使既有安装、跟踪记录与设置全部脱钩。

## 许可证

[MIT](LICENSE)
