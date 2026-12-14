Skill Lib 将技能发现、下载安装、软链接矩阵分发与 Antigravity 目录权限管理整合进 Paseo，并会根据 Paseo 的语言设置自动在英文与简体中文之间切换插件介绍与界面文案。

- **双目录检索**：同时支持搜索 `skills.sh`（含热门榜与历史榜）与 `SkillsMP`，支持可选填写 SkillsMP API Key 提升每日配额。
- **按 GitHub 地址添加**：粘贴 GitHub 仓库、子目录或 `SKILL.md` 链接即可解析预览与下载，固定分支与子路径，并提供去除前置 YAML 元数据的整洁 Markdown 预览。
- **Git 来源追踪与定时更新**：在本地记录完整 Git 来源元数据，支持定时上游检测、系统通知提醒与可选自动拉取。
- **内置软链接分发矩阵**：递归扫描来源目录中的 `SKILL.md` 文件夹（支持嵌套子 Skill），在矩阵视图中一键向各编程 Agent 目录创建或移除软链接，绝不覆盖冲突路径。
- **Antigravity (`agy v1.5.29+`) 目录权限管理**：自动同步 Global 白名单规则（`自动只读` / `自动读写` / `仅手动`），并实时放行 Paseo 中已运行的 Antigravity 会话对已授权来源目录的访问。
- **随系统/应用语言自动切换双语**：界面默认「跟随 Paseo」（自动匹配简体中文与英文），也可在设置中手动指定，同时提供对应的中英文插件商店介绍与清单描述。

## 工作原理

1. 「发现搜索」标签页搜索公开的 [skills.sh](https://skills.sh) 目录（含热门榜与历史榜），展示每个 Skill 的来源仓库（`owner/repo`）、`skillId` 与安装量。顶部可切换到 [SkillsMP](https://skillsmp.com) 搜索。
2. SkillsMP 的结果来自其官方 REST 接口，显示仓库星标数而非安装量；目录名中嵌着其他仓库的技能会被标记为「疑似转载」。SkillsMP 没有浏览接口，因此该来源只提供搜索框；匿名使用每天限 50 次，可选填 API Key 提高至账户套餐额度。
3. 点击预览时，插件通过 `git ls-remote`、`raw.githubusercontent.com` 或临时无 blob 的 `git` 克隆检查远端仓库，定位该 Skill 的 `SKILL.md`，自动剥离前置 YAML 元数据后展示整洁的 Markdown 正文与子路径。
4. 「地址添加」标签页接受 GitHub 仓库、目录或 `SKILL.md` 地址——例如 `https://github.com/owner/repo/tree/feature-branch/skills/name`。分支与子路径从地址中解析并固定，更新检查据此跟踪该分支而非默认分支；可正确解析多行缩进 YAML `description` 展示在元信息卡片中，并在内嵌滚动区中渲染去除前置 YAML 块的 Markdown 预览；分支名含斜杠的歧义会按仓库真实 ref 列表拆分。
5. 确认下载后，插件用 `git clone --depth=1 --filter=blob:none --no-checkout` 把仓库克隆到临时目录，只签出解析出的 Skill 子路径，去除 `.git` 元数据，校验 `SKILL.md`，再原子写入你指定的 Skill 来源目录。
6. 每个已下载 Skill 都会在宿主机本地（`~/.config/paseo-skills-sh/`）记录源仓库、分支、子路径、目录名、commit SHA 与 Git tree SHA。
7. 后台调度器定期对各跟踪仓库运行 `git ls-remote`，仅当所跟踪分支的 commit 变化时才克隆，并通过比较子路径 Git tree SHA 或仓库 commit SHA 判断是否有更新。
8. 「分发矩阵」标签页在已配置的 Skill 来源目录中递归扫描包含 `SKILL.md` 的文件夹（最多 6 层、上限 20,000 个目录，跳过隐藏目录、`node_modules` 与软链接，支持嵌套子 Skill），并以矩阵形式展示向各个 Agent 目标目录（默认 `~/.agents/skills` 与 `~/.claude/skills`）的软链接状态。点击单元格即可部署或取消部署软链接（Windows 为目录联接），绝不覆盖已有目录、文件或指向别处的链接；支持批量操作、失效链接集中查看与清理，以及对 Git 来源仓库执行安全的 fast-forward 拉取。
9. `agy v1.5.29` 及以上版本加固了软链接权限匹配，会按规范真实路径校验权限。Skill Lib 默认启用「自动只读」策略（可切换为「自动读写」或「仅手动」），会在启动、增删来源目录、下载 Skill 及执行分发部署时自动将 `read_file(<规范路径>)` / `write_file(<规范路径>)` 同步写入 `~/.gemini/antigravity-cli/settings.json`（Global 作用域，保留其他所有配置，同时保留单个目录的「未授权 / 只读 / 读写」手动覆写）。此外，通过 Paseo `agent.permission.before` 权限钩子，已运行的 Paseo `antigravity` 会话可直接实时放行已授权来源目录的文件访问（始终遵守 `deny` / `ask` 优先规则与 `realpath` 防软链接逃逸校验）。设置行右侧也提供复制按钮，方便按需粘贴到外部客户端的 `Shared` 作用域。

## 前置要求

- 需要 Paseo 0.18.2 或更高版本，且宿主机已启用插件；宿主机 `PATH` 中需有 `git`。
- 无需 GitHub REST API Token，仓库检查、下载与 Git 来源拉取依赖 `git` 与 `raw.githubusercontent.com`。
- 首次启动或从尚未配置目标目录的旧版升级时，若存在 `~/.config/paseo-skill-hub/config.json`，插件会以只读方式读取其中配置的来源目录与目标目录作为初始种子配置。
- 界面语言默认「跟随 Paseo」（根据 Paseo 语言设置自动显示英文或简体中文），也可在设置中手动切换。
- 本地开发与命令行说明见 [README.zh-CN.md](README.zh-CN.md)。

## 权限、数据访问与限制

- **下载需用户确认**：不会在无确认的情况下自动下载任何内容。只有在你选择目标目录与文件夹名并点击下载后，才会执行下载或重新下载。若目标文件夹已存在，插件会停下并要求显式确认覆盖。自动拉取更新默认关闭（`autoPull: false`），只有全局或单个 Skill 显式开启后才会执行。
- **软链接与克制的 Git 拉取**：部署仅在已配置的目标目录中创建软链接，取消部署只删除经核实指向该 Skill 的软链接，绝不覆盖冲突路径。Git 来源拉取仅执行非交互式 `git -c pull.rebase=false pull --ff-only`，绝不合并、变基或丢弃本地改动。
- **数据访问与网络目标**：搜索请求访问 `https://skills.sh`，SkillsMP 搜索访问 `https://skillsmp.com/api/v1/skills/search`。Skill 预览、下载与更新检查访问 `https://github.com`（通过 `git`）与 `https://raw.githubusercontent.com`。不会向外部发送提示词、会话内容或本地凭据。若你填写了 SkillsMP API Key，它只作为 Bearer Token 发往 `https://skillsmp.com`。
- **文件系统访问与 Antigravity 权限**：仅在存在时只读读取 `~/.config/paseo-skill-hub/config.json`，在路径输入框提供目录补全，将配置与已下载记录写入 `~/.config/paseo-skills-sh/`，扫描配置的来源与目标目录并在目标目录中管理软链接，仅在用户确认的目录下创建、更新或删除 Skill 文件夹，并在开启自动授权策略（`read` / `write`）或用户手动修改单目录权限时原子读写 `~/.gemini/antigravity-cli/settings.json`（权限 `0600`，保留无关配置）。遇到格式错误的 JSON 文件会报错并保持原文件不动；路径解析失败、命中 `deny`/`ask` 规则或存在软链接逃逸时严格拒绝自动放行。
- **限制**：下载与目录更新检查仅支持可通过 HTTPS 无交互访问的公开 GitHub 仓库（`owner/repo`）。若条目指向的上游仓库已迁移或删除技能，插件会指出具体仓库并建议更换来源。Antigravity 的 `Shared` 作用域不会直接写盘修改，需复制插件生成的规则并在外部 `agy` 中通过 `/permissions` 手动添加。
