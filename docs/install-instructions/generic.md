# Generic Installation Instructions

This page covers distro-specific prerequisites before [Shared Setup].

## .NET 9 SDK

Install [.NET 9 SDK] for building .NET projects.

## Node.js

Install [Node.js] 18 or newer so that `node` is on your `PATH`. `pnpm install`
needs it to get started, then downloads the pinned version that Vortex uses.

## Python And C/C++ Toolchain

Vortex depends on native Node modules which require [node-gyp]. You need a
[supported Python version] and a C/C++ toolchain.

### Windows

Use [Windows setup] for full Windows prerequisites.

### Linux

Install `make` and `gcc`. Common package names are `build-essential` on Debian
and Ubuntu, and `base-devel` on Arch Linux.

### Python 3.12+

Starting with Python 3.12 you also need `setuptools`. Verify your version with
`python3 --version`, then install the package through `pip` or your system
package manager.

## Next Step

After these prerequisites are installed, continue with [Shared Setup].

## Notes

- For NixOS, use [NixOS Setup] instead of [Shared Setup]

[.NET 9 SDK]: https://dotnet.microsoft.com/en-us/download/dotnet/9.0
[Node.js]: https://nodejs.org/en/download
[node-gyp]: https://github.com/nodejs/node-gyp
[NixOS Setup]: ./nixos.md
[Shared Setup]: ./shared.md
[Windows setup]: ./windows.md
[supported Python version]: https://devguide.python.org/versions/
