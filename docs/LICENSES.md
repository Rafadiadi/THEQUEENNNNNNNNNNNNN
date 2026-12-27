# Licences and corresponding source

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

