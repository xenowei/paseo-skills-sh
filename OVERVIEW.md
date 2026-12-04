Skills.sh lets you browse and search the public skills.sh catalog directly from Paseo's sidebar, download selected skill directories into custom folders on the daemon host, and monitor upstream Git repositories for updates.

## How it works

1. The Discover tab queries `skills.sh` public search and browse endpoints, showing each skill's source repository (`owner/repo`), `skillId`, and install count.
2. Selecting Preview inspects the remote repository via `git ls-remote`, `raw.githubusercontent.com`, or a temporary blobless `git` clone to locate the skill's `SKILL.md` and display its content and subpath before downloading.
3. Confirming a download clones the repository into a temporary folder using `git clone --depth=1 --filter=blob:none --no-checkout`, checks out only the resolved skill subpath, strips `.git` metadata, verifies `SKILL.md`, and atomically writes the files into your chosen target directory.
4. For each downloaded skill, the plugin records the source repository, branch, subpath, directory name, commit SHA, and Git tree SHA in host-local storage (`~/.config/paseo-skills-sh/`).
5. A background scheduler periodically runs `git ls-remote` against tracked repositories and only clones repositories whose `HEAD` commit changed, comparing either the subpath Git tree SHA or the repository commit SHA to detect updates.

## Setup

- Requires Paseo 0.18.2 or later with plugins enabled on the daemon host, and `git` available on the daemon host's `PATH`.
- Works without a GitHub REST API token because repository inspection and downloads rely on `git` and `raw.githubusercontent.com`.
- If you also use Skill Hub, the plugin reads `~/.config/paseo-skill-hub/config.json` read-only to pre-populate your Skill Hub source folders as download targets. Downloading a skill into a Skill Hub source folder makes it immediately available in Skill Hub for agent symlinking.
- See [README.md](README.md) for installation and local development commands.

## Capabilities, data access, and limitations

- **Runtime downloads and user confirmation**: Nothing is downloaded automatically without user confirmation. Downloading or re-downloading a skill only runs after you choose the target directory and folder name and press Download. If the destination folder already exists, the plugin halts and asks for explicit overwrite confirmation before replacing files. Automatic update pulls remain off by default (`autoPull: false`) and run only when explicitly enabled globally or per skill.
- **Data access and network destinations**: Search and browse requests contact `https://skills.sh`. Skill previews, downloads, and update checks contact `https://github.com` (via `git`) and `https://raw.githubusercontent.com`. No prompts, agent conversations, or local credentials are sent externally.
- **Filesystem access**: Reads `~/.config/paseo-skill-hub/config.json` read-only when present, lists host directories during path autocompletion, writes plugin configuration and tracked records to `~/.config/paseo-skills-sh/`, and writes or deletes skill directories only inside user-confirmed target paths. During updates, files are staged and atomically swapped so existing symlinks pointing to the skill folder stay intact.
- **Limitations**: Only public GitHub repositories (`owner/repo`) accessible over HTTPS without interactive prompts are supported.
