Skills.sh 让你可以在 Paseo 侧边栏直接浏览和搜索 skills.sh 公开目录，将选中的 Skill 下载到宿主机自定义目录，并在服务端定时检查上游 Git 仓库更新。

## 工作原理

1. **发现与搜索**：在「发现搜索」标签页调用 `skills.sh` 公开搜索与榜单接口，展示每个 Skill 的来源 GitHub 仓库（`owner/repo`）、`skillId` 与安装量。
2. **远程预览**：点击预览时，通过 `git ls-remote`、`raw.githubusercontent.com` 或临时无 blob 浅克隆精确定位对应 `SKILL.md` 所在子路径并渲染说明文档。
3. **干净下载**：确认下载后，服务端在临时目录执行 `git clone --depth=1 --filter=blob:none --no-checkout` 仅检出目标子路径，移除 `.git` 元数据并校验 `SKILL.md` 后，以同盘暂存 + 原子替换方式写入指定目录。
4. **元数据追踪**：在宿主机本地配置目录（`~/.config/paseo-skills-sh/`）持久化记录源仓库、分支、子路径、本地目录名、commit SHA 与 Git tree SHA。
5. **定时更新检查**：后台定时器按设定间隔先通过 `git ls-remote` 轻量比对上游 `HEAD`，仅当远端提交变化时才临时浅克隆校验；默认按 Skill 所在子路径的 tree SHA 判断更新，避免 Monorepo 中无关 Skill 改动触发误报。

## 使用准备

- 需要 Paseo 0.18.2 及以上版本并在 daemon 宿主机启用插件，同时要求宿主机 `PATH` 中已安装 `git`。
- 仓库检测与拉取全部基于 `git` 与 `raw.githubusercontent.com`，无需配置 GitHub REST API Token。
- 若本机同时安装并配置了 Skill Hub，插件会只读读取 `~/.config/paseo-skill-hub/config.json` 中的来源目录作为快捷目标；下载完成后即可在 Skill Hub 中一键软链接分发给各 Agent。
- 安装方法与本地开发命令请参阅 [README.zh-CN.md](README.zh-CN.md)。

## 功能范围、数据访问与限制

- **运行时下载与用户确认**：插件不会在未经确认的情况下下载或覆盖任何文件。下载 Skill 前需由用户确认目标目录与文件夹名称；若目标文件夹已存在，会暂停操作并要求用户明确确认覆盖。定时自动拉取默认关闭（`autoPull: false`），仅在用户在设置或单条 Skill 策略中主动开启后才自动覆盖本地目录。
- **网络请求与数据流向**：搜索与榜单请求发送至 `https://skills.sh`；预览、下载与更新检查仅访问 `https://github.com`（通过 `git`）及 `https://raw.githubusercontent.com`。插件不读取或上传对话内容、提示词及任何本地凭证。
- **文件系统权限**：仅在存在时只读读取 `~/.config/paseo-skill-hub/config.json`，在路径输入框提供目录补全，将配置与已下载记录写入 `~/.config/paseo-skills-sh/`，并仅在用户指定的目标目录下创建、更新或按确认删除 Skill 文件夹。更新时通过原子目录替换保留既有 Skill Hub 软链接有效。
- **已知限制**：仅支持可通过匿名 HTTPS 访问的公开 GitHub 仓库（`owner/repo`）。
