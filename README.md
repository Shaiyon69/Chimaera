<div align="center">

<img src="./resources/icon.png" width="144"/>

  <h1 align="center">Chimaera</h1>

  <p align="center">
    <strong>Chimaera is an open-source gaming platform for managing your whole game library in one place. It is a fork of Hydra Launcher, built with Tauri 2 and Rust, a React and TypeScript interface, and libtorrent as the torrent engine.</strong>
  </p>

</div>

## Features

- Add games that you own to your library
- Chat with friends in the Friends tab (shared with Messapp) and see what they are playing
- Back up your game saves locally or to your own Google Drive
- Unlock achievements
- Navigate through a rich catalogue with a powerful suggestion algorithm
- Discover new games that you haven't played before

## Build from source

Install dependencies with `yarn`, then run `yarn dev`. The `scripts` in `package.json` list every command.

### Local development requirements

- Node.js + Yarn
- Rust toolchain (for `hydra-native`)
- Git and a C++ toolchain (Visual Studio C++ Build Tools on Windows, GCC/Clang on Linux, Xcode command-line tools on macOS). The native build obtains CMake and CTest automatically through vcpkg.

After installing dependencies, `postinstall` now builds the Rust native addon automatically (`hydra-native/hydra-native.node`).

The native build includes a Rust wrapper around pinned libtorrent. Development and packaged torrenting no longer require Python.

On Windows x64 and Linux x64, the libtorrent bridge comes prebuilt from `native/torrent-bridge/prebuilt`, so installs skip compiling libtorrent through vcpkg. Other platforms build it from source. When a branch push changes `native/torrent-bridge` or `scripts/build-torrent-bridge.cjs`, the "Torrent bridge prebuilts" workflow rebuilds the binaries and commits them to that branch; until then, installs build the bridge from source. Set `HYDRA_TORRENT_BRIDGE_FROM_SOURCE=1` to always build it from source.

## Disclaimer

Chimaera is a personal, unofficial project. It is provided "as is", without warranty of any kind, as stated in the [MIT License](LICENSE). You use it entirely at your own risk.

- The author is not liable for any damage, data loss, account bans, legal claims or other consequences that come from using Chimaera.
- Chimaera does not host, store or distribute any games or copyrighted content. Download sources are added by the user and are not controlled or endorsed by the author.
- You are responsible for making sure that what you download and play is legal where you live. Support the developers of the games you enjoy.
- Chimaera is not affiliated with, endorsed by or connected to Hydra Launcher, Valve, Steam, or any game developer or publisher. All trademarks belong to their owners.

## Credits

Chimaera is a fork of [Hydra Launcher](https://github.com/hydralauncher/hydra), created by Los Broxas and its [contributors](https://github.com/hydralauncher/hydra/graphs/contributors). Most of Chimaera's foundation is their work. Hydra is used under the MIT License, and its original copyright notice is kept in [LICENSE](LICENSE). If you like Chimaera, please support the original project.

Chimaera also uses:

- [libtorrent](https://www.libtorrent.org/) for torrent downloads
- [Ludusavi](https://github.com/mtkennerly/ludusavi) for game save backups
- [umu-launcher](https://github.com/Open-Wine-Components/umu-launcher) and Proton for running Windows games on Linux
- [7-Zip](https://www.7-zip.org/) for extracting archives

## License

Chimaera is licensed under the [MIT License](LICENSE).
