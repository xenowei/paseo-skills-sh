Skill Library brings skill discovery and download into Paseo's sidebar. It searches two public catalogs, installs the skill you pick into a folder you choose on the daemon host, tracks the exact Git provenance, adds any GitHub folder by URL, and checks upstream repositories for updates on a schedule.

## How it works

1. The Discover tab searches the public [skills.sh](https://skills.sh) catalog, including its Trending and All-Time lists, and shows each skill's source repository (`owner/repo`), `skillId`, and install count. A source switch switches the tab to [SkillsMP](https://skillsmp.com) search instead.
2. SkillsMP results come from its documented REST endpoint. They show the repository's star count rather than installs, and folders whose name embeds a different repository are marked as likely re-uploads. SkillsMP has no browse endpoint, so that source shows a search box only; anonymous use allows 50 searches per day, and an optional API key raises the limit to the account's plan.
3. Selecting Preview inspects the remote repository via `git ls-remote`, `raw.githubusercontent.com`, or a temporary blobless `git` clone to locate the skill's `SKILL.md` and display its content and subpath before downloading.
4. The Add by URL tab accepts a GitHub repository, folder, or `SKILL.md` URL — for example `https://github.com/owner/repo/tree/branch/skills/name`. The branch and subpath are read from the URL and pinned, so update checks follow that branch rather than the repository default. Branch names containing slashes are split against the repository's real refs.
5. Confirming a download clones the repository into a temporary folder using `git clone --depth=1 --filter=blob:none --no-checkout`, checks out only the resolved skill subpath, strips `.git` metadata, verifies `SKILL.md`, and atomically writes the files into your chosen target directory.
6. For each downloaded skill, the plugin records the source repository, branch, subpath, directory name, commit SHA, and Git tree SHA in host-local storage (`~/.config/paseo-skills-sh/`).
7. A background scheduler periodically runs `git ls-remote` against tracked repositories and only clones repositories whose tracked branch commit changed, comparing either the subpath Git tree SHA or the repository commit SHA to detect updates.

## Setup

- Requires Paseo 0.18.2 or later with plugins enabled on the daemon host, and `git` available on the daemon host's `PATH`.
- Works without a GitHub REST API token because repository inspection and downloads rely on `git` and `raw.githubusercontent.com`.
- If you also use Skill Hub, the plugin reads `~/.config/paseo-skill-hub/config.json` read-only to pre-populate your Skill Hub source folders as download targets. Downloading a skill into a Skill Hub source folder makes it immediately available in Skill Hub for agent symlinking.
- See [README.md](README.md) for installation and local development commands.

## Capabilities, data access, and limitations

- **Runtime downloads and user confirmation**: Nothing is downloaded automatically without user confirmation. Downloading or re-downloading a skill only runs after you choose the target directory and folder name and press Download. If the destination folder already exists, the plugin halts and asks for explicit overwrite confirmation before replacing files. Automatic update pulls remain off by default (`autoPull: false`) and run only when explicitly enabled globally or per skill.
- **Data access and network destinations**: Search requests contact `https://skills.sh`, and SkillsMP searches contact `https://skillsmp.com/api/v1/skills/search`. Skill previews, downloads, and update checks contact `https://github.com` (via `git`) and `https://raw.githubusercontent.com`. No prompts, agent conversations, or local credentials are sent externally. A SkillsMP API key is sent only to `https://skillsmp.com` as a bearer token when you have entered one.
- **Filesystem access**: Reads `~/.config/paseo-skill-hub/config.json` read-only when present, lists host directories during path autocompletion, writes plugin configuration and tracked records to `~/.config/paseo-skills-sh/`, and writes or deletes skill directories only inside user-confirmed target paths. During updates, files are staged and atomically swapped so existing symlinks pointing to the skill folder stay intact.
- **Limitations**: Only public GitHub repositories (`owner/repo`) accessible over HTTPS without interactive prompts are supported. A skills.sh or SkillsMP entry whose upstream repository has since moved or deleted its skills cannot be downloaded from that entry; the plugin names the repository and suggests choosing another source.
