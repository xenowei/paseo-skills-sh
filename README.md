# Skill Lib for Paseo

[简体中文说明](README.zh-CN.md)

A [Paseo](https://paseo.sh) plugin for finding skills in [skills.sh](https://skills.sh) and [SkillsMP](https://skillsmp.com), downloading them into custom host directories with tracked Git provenance, adding any GitHub folder by URL, symlink-deploying discovered skills across coding agents, managing Antigravity (`agy`) directory allow rules, and checking upstream repositories for updates on a schedule.

## Features

- **Two catalogs, one search box**: Search `https://skills.sh/api/search`, browse its Trending and All-Time lists, and switch to SkillsMP for its own index. Results show which catalog they came from, and SkillsMP results show repository stars instead of installs and flag likely re-uploads.
- **Add by GitHub URL**: Paste a repository, folder, or `SKILL.md` URL such as `https://github.com/owner/repo/tree/feature-branch/skills/name`. The branch and subpath are pinned, so update checks follow that branch — including branches with slashes in their name. Multi-line YAML descriptions are extracted into the metadata card, and previews strip leading YAML frontmatter for clean Markdown reading inside a scrollable box.
- **Built-in Symlink Deploy Matrix (Skill Hub integrated)**: Recursively discovers `SKILL.md` folders across your configured Skill Source directories (including nested sub-skills, skipping hidden folders, `node_modules`, and symlinks) and deploys or undeploys directory symlinks (junctions on Windows) across agent target directories (`~/.agents/skills`, `~/.claude/skills`, `~/.gemini/config/skills`, OpenCode, Copilot, Pi, Oh My Pi, or custom paths). Conflicts are never overwritten, broken links can be reviewed and pruned safely, and Git-backed source directories support non-interactive fast-forward pulls (`git pull --ff-only`).
- **Antigravity (`agy` v1.5.29+) Automatic Directory Permissions**: Automatically syncs Global allow rules (`Auto Read` default, `Auto Read & Write`, or `Manual only`, with per-directory `Off`/`Read`/`Read & Write` overrides) for configured Skill Source directories into `~/.gemini/antigravity-cli/settings.json` on startup, source changes, downloads, and deploys without touching unrelated settings. A Paseo `agent.permission.before` hook also approves matching access for already-running Paseo `antigravity` sessions immediately without starting a new session (respecting `deny`/`ask` precedence and canonical `realpath` symlink checks), and each row provides a one-click rule copy action for external `Shared` scope via `/permissions`.
- **Tracked Git provenance**: Records `source`, `branch`, `subpath`, `commitSha`, `treeSha`, and `localDir` for every downloaded skill in `~/.config/paseo-skills-sh/`.
- **Scheduled update checks & auto-pull**: Periodically checks upstream via `git ls-remote` (no GitHub REST API rate limits), clones only when the tracked branch changes, compares subpath Git tree SHAs to avoid monorepo false positives, and supports pending update badges, Paseo notifications, one-click updates, and optional auto-pull.
- **Cross-platform & automatic bilingual UI**: Built with unified React Native primitives and Paseo Settings UI components for desktop, web, iOS, and Android. Defaults to `Follow Paseo` (automatically switching between English and Simplified Chinese based on your Paseo/system language, with an optional override in Settings) and provides matching localized Paseo listing metadata (`paseo-plugin.json` + `OVERVIEW.zh-CN.md`).

## Screenshots

| Discover & Search | Installed & Updates | Settings |
| --- | --- | --- |
| ![Discover](assets/discover.png) | ![Installed](assets/installed.png) | ![Settings](assets/settings.png) |

## Requirements

- Paseo `>=0.18.2` with plugins enabled (`Settings -> Plugins -> Enable plugins`).
- `git` installed on the Paseo daemon host.

## SkillsMP quota

SkillsMP's public API rejects requests without a query, so its catalog shows a search box only. Anonymous use is limited to 50 searches per day; an `sk_live_` API key entered in Settings raises the limit to your plan's allowance. The key is stored in this plugin's local config file (`~/.config/paseo-skills-sh/config.json`) and sent only to `https://skillsmp.com`.

## Installation

Install directly from GitHub:

```bash
paseo plugin add git:xenowei/paseo-skills-sh
```

Or install from the Paseo plugin registry once listed:

```bash
paseo plugin add xenowei/skills-sh
```

## Development and Testing

```bash
npm install
npm run typecheck
npm test
```

To try a working copy beside an installed release, install it under a separate runtime id:

```bash
paseo plugin add . --id skills-sh-dev
```

## Naming

The plugin ships as **Skill Lib**, but its registry id, package name and config directory keep the original `skills-sh` slug. Renaming the id would strand existing installs, their track records and their settings.

## Acknowledgements

- The built-in symlink deploy matrix, recursive `SKILL.md` discovery, broken-link cleanup, and safe fast-forward Git source pull features incorporate and adapt code from [**Skill Hub for Paseo (`paseo-skill-hub`)**](https://github.com/LucasLan666666/paseo-skill-hub) by **Lan Yuzhou** under the MIT License. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full copyright notice and license text.

## License

[MIT](LICENSE) — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party MIT notices.
