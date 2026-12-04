# Skill Library for Paseo

[简体中文说明](README.zh-CN.md)

A [Paseo](https://paseo.sh) plugin for finding skills in [skills.sh](https://skills.sh) and [SkillsMP](https://skillsmp.com), downloading them into custom host directories with tracked Git provenance, adding any GitHub folder by URL, and checking upstream repositories for updates on a schedule. Designed to work seamlessly alongside [Skill Hub](https://github.com/LucasLan666666/paseo-skill-hub).

## Features

- **Two catalogs, one search box**: Search `https://skills.sh/api/search`, browse its Trending and All-Time lists, and switch to SkillsMP for its own index. Results show which catalog they came from, and SkillsMP results show repository stars instead of installs and flag likely re-uploads.
- **Add by GitHub URL**: Paste a repository, folder or `SKILL.md` URL such as `https://github.com/owner/repo/tree/feature-branch/skills/name`. The branch and subpath are pinned, so update checks follow that branch — including branches with slashes in their name.
- **Custom target downloads & Skill Hub integration**: Automatically reads Skill Hub's configured source directories (`~/.config/paseo-skill-hub/config.json`) read-only as quick-pick targets, strips `.git` metadata, validates `SKILL.md`, and preserves Skill Hub symlinks via atomic directory swaps.
- **Tracked Git provenance**: Records `source`, `branch`, `subpath`, `commitSha`, `treeSha`, and `localDir` for every downloaded skill in `~/.config/paseo-skills-sh/`.
- **Scheduled update checks & auto-pull**: Periodically checks upstream via `git ls-remote` (no GitHub REST API rate limits), clones only when the tracked branch changes, compares subpath Git tree SHAs to avoid monorepo false positives, and supports pending update badges, Paseo notifications, one-click updates, and optional auto-pull.
- **Actionable failures**: A catalog entry whose repository has since moved its skills names the repository and suggests another source instead of failing silently.
- **Cross-platform & bilingual**: Built with React Native primitives and Paseo UI components for desktop, web, iOS, and Android, with English and Simplified Chinese UI.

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

The plugin ships as **Skill Library**, but its registry id, package name and config directory keep the original `skills-sh` slug. Renaming the id would strand existing installs, their track records and their settings.

## License

[MIT](LICENSE)
