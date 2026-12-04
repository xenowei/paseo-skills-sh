Skill Library 把技能发现与下载放进 Paseo 侧边栏。它搜索两个公开目录，把选中的 Skill 安装到你在宿主机上指定的目录，记录完整的 Git 来源信息，支持直接粘贴 GitHub 地址添加 Skill，并按设定间隔检查上游更新。

## 工作原理

1. 「发现搜索」标签页搜索公开的 [skills.sh](https://skills.sh) 目录（含热门榜与历史榜），展示每个 Skill 的来源仓库（`owner/repo`）、`skillId` 与安装量。顶部可切换到 [SkillsMP](https://skillsmp.com) 搜索。
2. SkillsMP 的结果来自其官方 REST 接口，显示仓库星标数而非安装量；目录名中嵌着其他仓库的技能会被标记为「疑似转载」。SkillsMP 没有浏览接口，因此该来源只提供搜索框；匿名使用每天限 50 次，可选填 API Key 提高至账户套餐额度。
3. 点击预览时，插件通过 `git ls-remote`、`raw.githubusercontent.com` 或临时无 blob 的 `git` 克隆检查远端仓库，定位该 Skill 的 `SKILL.md`，在下载前展示其内容与子路径。
4. 「地址添加」标签页接受 GitHub 仓库、目录或 `SKILL.md` 地址——例如 `https://github.com/owner/repo/tree/branch/skills/name`。分支与子路径从地址中解析并固定，更新检查跟踪的是该分支而非仓库默认分支。分支名包含斜杠的歧义会用仓库真实 ref 列表拆分。
5. 确认下载后，插件用 `git clone --depth=1 --filter=blob:none --no-checkout` 把仓库克隆到临时目录，只签出解析出的 Skill 子路径，去除 `.git` 元数据，校验 `SKILL.md`，再原子写入你指定的目标目录。
6. 每个已下载 Skill 都会在宿主机本地（`~/.config/paseo-skills-sh/`）记录源仓库、分支、子路径、目录名、commit SHA 与 Git tree SHA。
7. 后台调度器定期对各跟踪仓库运行 `git ls-remote`，仅当所跟踪分支的 commit 变化时才克隆，并通过比较子路径 Git tree SHA 或仓库 commit SHA 判断是否有更新。

## 前置要求

- 需要 Paseo 0.18.2 或更高版本，且宿主机已启用插件；宿主机 `PATH` 中需有 `git`。
- 无需 GitHub REST API Token，仓库检查与下载依赖 `git` 与 `raw.githubusercontent.com`。
- 若同时使用 Skill Hub，插件会只读读取 `~/.config/paseo-skill-hub/config.json`，把你配置的来源目录作为下载目标快捷项。下载到 Skill Hub 来源目录后，即可在 Skill Hub 中一键软链接分发给各 Agent。
- 安装命令与本地开发说明见 [README.zh-CN.md](README.zh-CN.md)。

## 权限、数据访问与限制

- **下载需用户确认**：不会在无确认的情况下自动下载任何内容。只有在你选择目标目录与文件夹名并点击下载后，才会执行下载或重新下载。若目标文件夹已存在，插件会停下并要求显式确认覆盖。自动拉取更新默认关闭（`autoPull: false`），只有全局或单个 Skill 显式开启后才会执行。
- **数据访问与网络目标**：搜索请求访问 `https://skills.sh`，SkillsMP 搜索访问 `https://skillsmp.com/api/v1/skills/search`。Skill 预览、下载与更新检查访问 `https://github.com`（通过 `git`）与 `https://raw.githubusercontent.com`。不会向外部发送提示词、会话内容或本地凭据。若你填写了 SkillsMP API Key，它只作为 Bearer Token 发往 `https://skillsmp.com`。
- **文件系统权限**：仅在存在时只读读取 `~/.config/paseo-skill-hub/config.json`，在路径输入框提供目录补全，将配置与已下载记录写入 `~/.config/paseo-skills-sh/`，并仅在用户指定的目标目录下创建、更新或按确认删除 Skill 文件夹。更新时通过原子目录替换保留既有 Skill Hub 软链接有效。
- **限制**：仅支持可通过 HTTPS 无交互访问的公开 GitHub 仓库（`owner/repo`）。若 skills.sh 或 SkillsMP 的条目所指向的上游仓库已迁移或删除技能，该条目无法下载；插件会指出具体仓库并提示换一个来源。
