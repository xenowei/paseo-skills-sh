# Skills.sh for Paseo

[简体中文说明](README.zh-CN.md)

A [Paseo](https://paseo.sh) plugin for browsing and searching [skills.sh](https://skills.sh), downloading selected skills into custom host directories with tracked Git metadata, and checking upstream repositories for updates on a schedule. Designed to work seamlessly alongside [Skill Hub](https://github.com/LucasLan666666/paseo-skill-hub).

## Features

- **Sidebar search & discovery**: Search `https://skills.sh/api/search` directly inside Paseo, browse Trending and All-Time lists, inspect install counts and GitHub sources (`owner/repo`), and preview `SKILL.md` before downloading.
- **Custom target downloads & Skill Hub integration**: Automatically reads Skill Hub's configured source directories (`~/.config/paseo-skill-hub/config.json`) read-only as quick-pick targets, strips `.git` metadata, validates `SKILL.md`, and preserves Skill Hub symlinks via atomic directory swaps.
- **Tracked Git provenance**: Records `source`, `branch`, `subpath`, `commitSha`, `treeSha`, and `localDir` for every downloaded skill in `~/.config/paseo-skills-sh/`.
- **Scheduled update checks & auto-pull**: Periodically checks upstream via `git ls-remote` (no GitHub REST API rate limits), clones only when `HEAD` changes, compares subpath Git tree SHAs to avoid monorepo false positives, and supports pending update badges, Paseo notifications, one-click updates, and optional auto-pull.
- **Cross-platform & bilingual**: Built with React Native primitives and Paseo UI components for desktop, web, iOS, and Android, with English and Simplified Chinese UI.

## Screenshots

| Discover & Search | Installed & Updates | Settings |
| --- | --- | --- |
| ![Discover](assets/discover.png) | ![Installed](assets/installed.png) | ![Settings](assets/settings.png) |

## Requirements

- Paseo `>=0.18.2` with plugins enabled (`Settings -> Plugins -> Enable plugins`).
- `git` installed on the Paseo daemon host.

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

## License

[MIT](LICENSE)
