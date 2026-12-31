# Shared Setup

Use this page after you have installed the prerequisites from a distro-specific
guide or from [Generic Installation Instructions].

These steps cover the shared repository bootstrap flow for Windows and Linux.

You need `pnpm` and any `node.js` 18 or newer on your `PATH`. They only bootstrap
the install: the repository pins its own `pnpm` and `node.js` versions and fetches
them, so no version manager is involved.

## Setup

1. Clone the repository through your git client or CLI with submodules, then open a terminal in that folder:

Linux:

```bash
git clone --recurse-submodules https://github.com/Nexus-Mods/Vortex.git
cd Vortex
```

Windows:

```powershell
git clone --recurse-submodules https://github.com/Nexus-Mods/Vortex.git C:\v
cd C:\v
```

Use `C:\v` on Windows to avoid path length issues.

2. Check that `node --version` works. If it doesn't, install `node.js` from your
   platform's prerequisites page. Then install [pnpm]:

Linux:

```bash
curl -fsSL https://get.pnpm.io/install.sh | sh -
```

Windows:

```powershell
winget install -e --id pnpm.pnpm
```

Close and reopen your terminal so `pnpm` resolves from `PATH`, then verify with
`pnpm --version`.

If Windows Defender blocks the winget binary, use pnpm's own installer instead:

```powershell
Invoke-WebRequest https://get.pnpm.io/install.ps1 -UseBasicParsing | Invoke-Expression
```

3. Install Vortex dependencies:

```bash
pnpm install
```

If this fails with `Error during pnpmfile execution` and `program not found`,
`node` is not on your `PATH`. Install it, reopen your terminal and try again.

The versions you installed in step 2 only bootstrap the process. `pnpm` reads
`packageManager` from `package.json`, switches itself to that exact version, then
downloads the pinned `node.js` runtime declared in `devEngines.runtime`. Building
the native modules is the slow part of this step.

The repository pins pnpm 12. A pnpm 11 install (11.10 or newer) still switches to
it, so you do not need to upgrade your global `pnpm` first. To upgrade it anyway,
run `pnpm self-update` outside the repository. If `pnpm --version` still reports
an older version afterwards, an older `pnpm` is earlier on `PATH`: find it with
`where.exe pnpm` on Windows or `which -a pnpm` on Linux.

This also installs the git pre-commit hook for auto-formatting. If the hook is
missing, install it by hand:

```bash
pnpm run prepare
```

## Verify Setup

```bash
git --version
pnpm --version
pnpm exec node --version
pnpm nx --version
python3 --version
dotnet --list-sdks
```

`pnpm exec node --version` reports the repository's pinned `node.js` version,
which is not necessarily the one on your `PATH`.

## Notes

- A global `node.js` is required because pnpm 12 runs `.pnpmfile.cjs` and the root
  `preinstall` script with the `node` on your `PATH`, before the pinned runtime is
  available. Its version doesn't have to match the pinned one, which is set by
  `devEngines.runtime` in `package.json`.
- Corepack and `npm` are not required.
- `nx` is a dev dependency of the repository. Always run it as `pnpm nx <target>`;
  do not install it globally.
- Your global `node.js` will not conflict with the pinned one, because repository
  scripts resolve `node` from `node_modules/.bin` first.
- Yarn 1 is only used by the Flatpak packaging flow. See [Flatpak maintenance].

[Generic Installation Instructions]: ./generic.md
[Flatpak maintenance]: ../flatpak/maintenance.md
[pnpm]: https://pnpm.io/installation
