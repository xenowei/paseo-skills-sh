# Third-Party Notices

This software incorporates and adapts code from third-party open-source software.

## Skill Hub for Paseo (`paseo-skill-hub`)

- **Project**: Skill Hub for Paseo (`paseo-skill-hub`), v0.2.2 (commit `b1985eb6`)
- **Repository**: https://github.com/LucasLan666666/paseo-skill-hub
- **Copyright**: Copyright (c) 2026 Lan Yuzhou
- **License**: MIT License

Portions adapted into Skill Lib:

- `server/deploy.ts` — recursive `SKILL.md` scanning, symlink deploy/undeploy, conflict detection, broken link pruning, and local `SKILL.md` reader
- `server/deploy-git.ts` — non-interactive fast-forward Git source pull and repository inspection
- `client/DeployTab.tsx` — deploy matrix UI, batch actions, broken-link cleanup sheet, and skill preview sheet
- `client/targets.ts` and `client/pull.ts` — target path/label helpers and pull summary formatting
- Related deploy contracts and error codes in `shared/contracts.ts`, Agent Target Directory management in `client/SettingsTab.tsx`, and deploy/target strings in `client/i18n.ts`

```text
MIT License

Copyright (c) 2026 Lan Yuzhou

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
