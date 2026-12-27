# Pion — Chess Lab

A static desktop-first chess trainer in Indonesian. Includes five WebAssembly engines (Reckless, Stockfish, PlentyChess, Obsidian and Leela Chess Zero), chess.js legal move validation, a maximum-strength bot opponent, a full-control mode for both colors, automatic live move recommendations with board arrows, FEN/PGN import, PGN export, local session persistence, and post-game analysis with estimated accuracy.

## Buka tanpa ChatGPT

Aplikasi ini adalah web mandiri. Semua aturan catur, engine, dan analisis berjalan langsung di browser. Tidak membutuhkan akun ChatGPT, API key, database, atau backend.

### Main online

Situs: **https://pion-chess-lab.vercel.app**. Engine dan gambar bidak disertakan dalam repositori. Font Google bersifat opsional; browser memakai font cadangan jika tidak dapat memuatnya.

### Jalankan di PC sendiri

Pasang Node.js 20 atau lebih baru, lalu jalankan:

```sh
git clone https://github.com/Rafadiadi/THEQUEENNNNNNNNNNNNN.git
cd THEQUEENNNNNNNNNNNNN
npm start
```

Buka **http://localhost:3000**. `npm start` memakai server lokal tanpa dependensi tambahan; `npm install` tidak diperlukan untuk bermain. Jangan membuka `dist/index.html` dengan `file://`, karena engine Web Worker memerlukan HTTP/HTTPS.

Jika Python tersedia, alternatifnya:

```sh
python -m http.server 8000 --directory dist
```

Buka **http://localhost:8000**. Riwayat disimpan hanya di browser/origin yang sama; riwayat dari situs lama tidak otomatis pindah. Ekspor dan impor PGN untuk memindahkannya.

### Development dan pengujian

```sh
npm ci
npm test
```

### Hosting lain

Unggah isi folder `dist/` ke hosting statis apa pun. Push ke GitHub tidak memperbarui situs; deploy ke Vercel dijalankan terpisah. Tidak ada build step, integrasi ChatGPT, atau secret yang diperlukan oleh aplikasi.

## Play modes

**Lawan bot** gives one color to the player and the other to Reckless at the selected bot level: Santai (Level 1), Menengah (Level 2), Menantang (Level 3), or Maksimal (Level 4, Skill Level 20, up to depth 20 or 1200ms). Choosing Santai recommendations never weakens a bot set to Maksimal.

## 4-Level Human-like Play + Adaptive Mode (`dist/humanize.js`)

Both **Lawan bot** and **Rekomendasi langkah (`LiveCoach`)** support 4 base levels plus an **Adaptif** human mode:
- **Santai (Level 1)**: Most frequent `miss` (55–114 cp) and `bad` (115–280 cp) moves, bounded at 280 cp max loss with short cooldowns (1–2 turns).
- **Menengah (Level 2)**: Fewer errors (45–190 cp loss) with longer cooldowns (2–3 turns).
- **Menantang (Level 3)**: More consistent (30–125 cp loss, rare `bad` slips) with 3–5 turn cooldowns.
- **Maksimal (Level 4)**: Adds zero intentional mistakes and preserves the engine's final move.
- **Adaptif (`adaptive`)**: Recommendations measure the opponent's accuracy during the game (`rivalAccuracy` in `dist/pace.js`) and move their own target with it, in every playing style: stronger against accurate play or while there is no lead, looser against weak play, normally in the eighties. Won positions and forced mates are protected as at the Sacrifice level. The bot's Adaptif level still switches between `0`, `5`, `12`, and `20` per position.

Run `node tests/humanize-check.mjs` to verify error-rate ordering across all 4 levels, evaluation loss bounds, cooldown enforcement, and real Reckless MultiPV behavior.

**Kontrol penuh** lets the player move both colors in legal turn order, with no automatic opponent moves. Suggestions follow the side to move. Undo removes one ply. The review reports White/Black accuracy and PGN exports identify both colors as player controlled. Both modes support FEN/PGN import and promotion for either color.

The mode picker can change the current session without resetting the board. Switching to a bot gives the current side to move to the player. Any pending reply from the prior mode is ignored. The mode is saved with the session.

`node tests/modes-check.mjs` exercises the app's DOM handlers with controlled engine replies, covering both colors, undo, black promotion, maximum bot strength with casual hints, a late bot reply after switching mode, analysis labels, and PGN export. It is a DOM integration check, not a visual browser test.

### Sacrifice recommendations and game data

Recommendations use the `sacrifice-coach` profile and aim for an average accuracy in the eighties (`dist/pace.js`). The coach grades the moves really played with its own searches; when the average runs above the target it recommends a weaker move, names it as deliberate and shows the engine's move. It never does so when the result would leave the player clearly worse. A deeper search looks for wins first: a forced mate it finds is always played, and with an advantage of five pawns or more the advised move is searched again and must keep at least four. Smaller advantages may be given back. Sacrifices within 100 centipawns of the best move get two deeper searches (`SacrificeJudge` in `dist/sacrifice.js`, up to three candidates per position); a confirmed one is always advised. The same judge checks real sacrifices played by either side and triggers the Brilliant animation. The Sacrifice bot keeps its own blunder-prone profile.

Sacrifice recommendations also read the game corpus (12 million position observations) and `dist/data/rare-moves.js`: 98,643 moves in 50,884 positions, extracted from 4.2 million Lichess games, that are rarely played yet score as well as the usual choice. A rarely chosen move that scores well gets a lift, a commonly played one a smaller lift; both rank below Tal's own book and only reorder moves within the evaluation budget. The coach draws at random among those moves, better ones more often: up to 90 centipawns below the best in equal or better positions, 25 when behind. Lines played in the first 40 plies of earlier games are remembered in the browser (`pion-sacrifice-lines`) and become less likely. The ordinary, slightly inaccurate choices prefer moves found in real games. The explanation shows how often the move was played. Few positions after the opening occur in the data, so later moves rest on the engine and Tal's style. The Sacrifice bot does not use this data. Every sacrifice within reach is checked with two deeper searches (`SacrificeJudge` in `dist/sacrifice.js`) and always advised when it holds. The same check runs after each move by either side and starts the Brilliant animation (`celebrate` in `dist/board3d.js`).

## Live recommendations

Suggestions are enabled by default and refresh at the beginning of the player's turn, including after each bot reply, after undo, and after loading a position or saved game. The coach has its own Santai (Skill Level 0), Menengah (5), Menantang (12), and Maksimal (20) selector, independently of the maximum-strength bot opponent. Santai uses 350ms/depth 12; Maksimal uses 1200ms/depth 20. Both the selected level and the enabled preference persist in this browser. Reckless has no strength setting, so lower levels choose from its shallow candidates with a random handicap (`pickBySkill` in `dist/engine.js`); they are not a trained human imitation model. The panel shows SAN, source/destination squares, evaluation from White's perspective, and actual reached depth. Its arrow follows board orientation. A toggle saves the user's preference; selecting a suggestion only highlights the piece and never plays the move. Advice is hidden while viewing history, during the bot's turn, and after the session ends. Results from superseded positions or strength selections are ignored.

Run `node tests/hints-check.mjs` for live coaching and stale-result regression checks, including an actual Reckless bot-reply-to-recommendation flow. Post-game accuracy should be interpreted as assisted practice when suggestions were used.

## Counterattacking Chess

The default recommendation style is Counterattacking Chess: dynamic play, active defense, initiative and counterplay. Additional styles include **Nakamura (`nakamura`)** (flexible anti-theory openings, middlegame tactical complications and swindle resilience when trailing, and active practical endgames), **Objective Reckless (`objective`)**, and **Asimetris (`sabotage-top`)** for local two-player pranks. The style is saved in the browser and applies to the player's recommendations in both play modes; post-game evaluation stays objective at maximum strength.

Counterattacking recommendations request up to five Reckless MultiPV candidates. Candidates are compared from the same completed depth. Legal moves receive style preferences for checking, capturing an attacker, creating threats against valuable pieces, increasing king pressure, and activating pieces toward the center and enemy half. The UI explains the selected move's main preference.

Style concessions are bounded relative to the strongest evaluated candidate: 35 centipawns at Maksimal, 60 at Menantang, 110 at Menengah, and 220 at Santai. Known winning mating lines take priority; in a known forced loss the selection preserves the longest reported mate distance. Lower levels retain reduced engine skill and wider concessions. This is a transparent candidate-selection heuristic over Reckless evaluations, not a separately trained human-style engine or a guarantee that every position permits a sound attack.

`node tests/counterplay-check.mjs` covers candidate selection for both colors, legal responses to check, evaluation limits, mating outcomes, style changes, MultiPV parsing and a real Reckless tactical position.

## Draws and engine context

All bot, coach and review searches reconstruct the position from its initial FEN and complete UCI move history. Sending only the final FEN loses repetition information. Review evaluation also retains repetition history and scores the terminal drawn position as 0. A recommendation cache includes history as well as FEN and skill.

The result explains whether a draw is caused by threefold repetition, stalemate, insufficient material, or fifty moves without pawn moves/captures. This training app automatically ends the game at the threefold or fifty-move threshold. Strength settings affect move selection; they do not guarantee a win, loss, or draw.

`node tests/draws-check.mjs` checks the rules and explanations. The coach and DOM integration checks cover UCI move histories, cache refresh on changed history, and the final evaluation of a repetition draw.

## Analysis

Analysis evaluates every position, including the initial and final position, at full engine strength, up to depth 14 or 700ms each. Scores are normalized to White. For each move, logistic win-probability loss is mapped to a clamped 0–100 move accuracy, then averaged by player. This is a training estimate, not an official Chess.com or Chessvision accuracy. The opponent and post-game review both use full engine strength. Scores and engine depth are based on actual engine output.

## Licensing and corresponding source

Reckless 0.10.0-dev, AGPLv3: https://github.com/codedeliveryservice/Reckless/tree/8d7d1dd88eef69182b16fc10cfda0fc1daabac75 . `dist/vendor/reckless/reckless-source.tar.gz` holds the exact modified source. The change adds a combined depth and time limit (`go_depth_time`). Single-threaded build, so no cross-origin isolation headers are needed:

```
RUSTFLAGS="-C target-feature=+simd128,+bulk-memory" cargo build --lib --target wasm32-unknown-unknown --release --no-default-features
wasm-bindgen target/wasm32-unknown-unknown/release/reckless.wasm --target web --out-dir pkg
wasm-opt -O3 pkg/reckless_bg.wasm -o reckless-8d7d1dd.wasm   # plus --enable-* for the features used
```

Obsidian, GPLv3: https://github.com/gab8192/Obsidian/tree/720614a61ed6201037516d555f0bd2f7e5aeae3c . `dist/vendor/obsidian/obsidian-source.tar.gz` holds the exact modified source and `build-wasm.sh` (emscripten, single-threaded). Its network is `net89perm.bin` from gab8192/Obsidian-nets.

Stockfish 19, GPLv3: the full-network single-threaded web build 19.0.2 from https://github.com/nmrugg/stockfish.js/tree/v19.0.2 . `dist/vendor/stockfish/stockfish-source.tar.gz` holds that source; `make-module.py` turns its script into a module. The network is `nn-1a298aa575a0.nnue` from https://tests.stockfishchess.org/nns .

PlentyChess 8.0.0, GPLv3: https://github.com/Yoshie2000/PlentyChess/tree/b-v8.0.0 . `dist/vendor/plentychess/plentychess-source.tar.gz` holds the exact modified source and `build-wasm.sh`. The search runs inside the calling thread. Its network is `0178r` from https://github.com/Yoshie2000/PlentyNetworks/releases .

Leela Chess Zero 0.32.1, GPLv3: https://github.com/LeelaChessZero/lc0/tree/v0.32.1 . `dist/vendor/lc0/lc0-source.tar.gz` holds the exact modified source and `build-wasm.sh` (Eigen backend; search and watchdog take turns in one thread). Leela is made for graphics cards: the recommended network reaches about 13 positions per second here, so the build uses the small 128x10 network 744706 from https://storage.lczero.org/files/networks-contrib/ , which reaches about 140. It searches far fewer positions than the other four and misses long mates more often.

`dist/engines.js` lists the engines offered in Settings; the choice is stored in `pion-engine`. Each engine has a `worker.js` with its file and exact size, which `tests/engine-cli.mjs` checks. `PACE` in `dist/pace.js` keeps the Sacrifice accuracy of the engines close together.

The application source is licensed GPLv3, see LICENSE.

chess.js v1.4.0, BSD-2-Clause: https://github.com/jhlywa/chess.js/tree/v1.4.0 . Piece graphics: Cburnett by Colin M. L. Burnett, CC BY-SA 3.0, distributed by lichess-org/lila. Upstream licenses are provided with the app. Fonts (Bricolage Grotesque, Atkinson Hyperlegible Next) are self-hosted under the OFL.

Photo/screenshot board recognition is not included in this version.

## Papan 3D

`dist/board3d.js` menggambar papan WebGL dengan three.js 0.188 (`dist/vendor/three.min.js`, dibundel dengan esbuild hanya untuk kelas yang dipakai). Bentuk bidak dibuat lewat kode, tanpa file model. Papan 2D tetap menjadi sumber interaksi keyboard dan pembaca layar, serta dipakai otomatis jika WebGL tidak tersedia. Pilihan tampilan disimpan di `pion-board-view`.

## Windows app

`desktop/` packs the same `dist/` website into a Tauri app that works offline. Build it with Rust and Node:

```
cd desktop
npm install
npm run build
```

`TAURI_SIGNING_PRIVATE_KEY` (path of the updater key) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty) must be set. The key is not in this repository; without it, installed apps reject updates. The app was built with the `x86_64-pc-windows-gnullvm` toolchain, llvm-mingw and `RUSTFLAGS=-C target-feature=+crt-static`; that target needs `WebView2Loader.dll` beside the program, so the file is bundled.

On start the app reads `latest.json` from the newest GitHub release and asks before it installs an update. To publish one, raise `version` in `desktop/src-tauri/tauri.conf.json`, build, and attach the installer and a `latest.json` with the contents of the `.sig` file to the release.

## Mikhail Tal data

`scripts/learn-tal.mjs` reads the PGN Mentor archive (2,431 games) and writes `dist/data/tal-games.js` (every move Tal played, 86,860 moves in 70,823 positions) and `dist/tal-taste.js` (how much each kind of move attracted him compared with the other good moves). Where a position is not in the archive, the taste guides the choice. On 501 positions from games it did not learn from, the chooser picks Tal's real move about 44% of the time; the earlier hand-written rules reached 32%.

## Automatic engine

`dist/auto-engine.js` adds the choice **Otomatis**. Reckless starts, reviews the game and guards won positions; Obsidian, PlentyChess, Stockfish and Leela join as they load. `pickEngine` chooses one per turn from the position, the opponent's accuracy and the engines already used. Accuracy entries are aligned with each engine's own pace (`PACE`), so the average stays the same as with one engine.

## Heaven level

`dist/council.js`: all loaded engines search the position together, then the calculating engines search the position after each proposed move, and the best average winning chance is played. Proposals of Leela count, her numbers do not. When a mate is found the engines search again for a shorter one and keep to it. Choosing Heaven moves the engine choice to Otomatis, and the bot is never weakened at this level.
