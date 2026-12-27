<p align="center"><img src="dist/icon.svg" width="96" alt=""></p>
<h1 align="center">Crescendo</h1>
<p align="center">Five chess engines, one board. A trainer that plays, advises, reviews your games and learns from them, entirely on your own device.</p>
<p align="center">
<a href="https://github.com/Rafadiadi/crescendo-chess/actions/workflows/test.yml"><img src="https://github.com/Rafadiadi/crescendo-chess/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
<a href="https://github.com/Rafadiadi/crescendo-chess/releases/latest"><img src="https://img.shields.io/github/v/release/Rafadiadi/crescendo-chess" alt="Latest release"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue" alt="GPL 3.0"></a>
</p>

![The coach finds the queen sacrifice in Morphy's Opera Game](docs/preview.png)

A crescendo grows stronger as it goes on, and so does the coach: it learns from every game you finish. The interface is in Indonesian.

## Install on Windows

1. Open the [latest release](https://github.com/Rafadiadi/crescendo-chess/releases/latest) and download `Crescendo_…_x64-setup.exe` (about 435 MB, all engines included).
2. Run it. No administrator rights are needed. The installer is not signed with a paid certificate, so Windows may say "Windows protected your PC": choose **More info**, then **Run anyway**.
3. Play. The app works offline and asks before it installs a new version.

Every finished game is saved as a PGN file in `Documents\Crescendo\Games`. An installed copy of the earlier Pion app updates itself to Crescendo and keeps its games and settings.

## Run it in a browser

Node.js 20 or newer is enough; nothing has to be installed or built.

```sh
git clone https://github.com/Rafadiadi/crescendo-chess.git
cd crescendo-chess
npm start
```

Open http://localhost:3000. The repository is large (several hundred MB) because it contains the engines and their networks. The files in `dist/` can also be served by any static web host.

## What it does

- **Five engines in WebAssembly**: Reckless, Stockfish, PlentyChess, Obsidian and Leela Chess Zero. **Otomatis** changes the engine every turn; **Heaven** lets all of them decide together and looks for the shortest mate.
- **A coach with a personality**: advice in the style of Mikhail Tal (learned from 2,431 of his games), Nakamura, Petrosian or a counterattacker, at levels from casual to perfect.
- **Human accuracy on purpose**: the Adaptif and Sacrifice levels aim for results in the eighties instead of the engine's 99%, but never let go of a forced mate.
- **Learning from every game**: moves that failed are not advised again in the same position, and the phase where games slip away is played more carefully next time.
- **Game review**: accuracy, evaluation graph, better moves and detection of real sacrifices.
- **3D and 2D board**, keyboard control, PGN and FEN import, PGN export with evaluations.

| Review | History and learning |
| --- | --- |
| ![Review of a finished game](docs/review.png) | ![Accuracy per phase and what was learned](docs/history.png) |

## How it is built

```mermaid
flowchart LR
  subgraph App[Browser or Tauri window]
    UI[app.js<br>game flow] --> Coach[hints.js<br>coach]
    UI --> Board[board3d.js<br>three.js]
    Coach --> Style[styles<br>Tal, Nakamura, Petrosian]
    Coach --> Pace[pace.js<br>accuracy control]
    Memory[experience.js<br>lessons and phases] --> Coach
    UI --> Memory
  end
  Coach --> Engines[engine.js<br>UCI]
  UI --> Engines
  Engines --> W[Web Workers<br>five WebAssembly engines]
  UI --> Rust[Rust commands<br>PGN folder, updates]
```

Plain JavaScript modules without a framework or build step, engines written in Rust and C++ compiled to WebAssembly, and a small Tauri shell in Rust. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the parts and the measurements behind them.

## Development

```sh
npm ci
npm run test:logic     # rules, coach, styles, learning, page (jsdom)
npm run test:engines   # every WebAssembly engine
```

### Windows app

With Rust and Node: `cd desktop`, `npm install`, `npm run build`. `TAURI_SIGNING_PRIVATE_KEY` (path of the updater key) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` must be set. The key is not in this repository; without it, use your own key pair and update address in `desktop/src-tauri/tauri.conf.json`. The releases are built with the `x86_64-pc-windows-gnullvm` toolchain, llvm-mingw and `RUSTFLAGS=-C target-feature=+crt-static`; that target needs `WebView2Loader.dll` beside the program, so the file is bundled.

To publish a version, raise it in `desktop/src-tauri/tauri.conf.json`, `desktop/src-tauri/Cargo.toml` and `package.json`, build, and attach the installer and a `latest.json` with the contents of the `.sig` file to a GitHub release.

## Fair play

Crescendo is for training and for games where everybody knows an engine is used. Using it in rated online games breaks the rules of every chess site.

## Licence

GPL-3.0, see [LICENSE](LICENSE). The engines, piece graphics, fonts and game data have their own licences; [docs/LICENSES.md](docs/LICENSES.md) lists them with the source of every engine. Crescendo is not affiliated with Hikaru Nakamura, Chess.com, Lichess or the engine projects.
