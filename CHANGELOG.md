# Changelog

## 2.0.6

- Fixed a critical startup loop where restoring a saved game with prior analysis re-ran the boot effect and repeatedly spawned WebAssembly engine workers, freezing the machine.
- Deferred WASM engine startup until after the Auth screen and terminated engine workers cleanly on unmount.
- Added automatic cleanup of leftover `Crescendo-*-updater-*` folders in Windows `%TEMP%` on app startup so updates leave zero leftover installer junk.

## 2.0.5

- Connected live Supabase Auth (email/password signup & login) and cloud game history sync (`profiles` + `games` with Row Level Security) on `crescendo-chess` (Singapore `ap-southeast-1`).
- Saved games now record the player's bottom board color in PGN metadata.

## 2.0.4

- Rebuilt the Crescendo UI in Next.js 15 + React 19 + strict TypeScript on top of the Rust Tauri desktop shell.
- Added an Auth welcome screen (Supabase email/password registration & login plus offline Guest mode) and a full Homepage Lobby with mode selection, recent games, and resume bar.
- Added full Chess Clock time controls: untimed, standard Bullet/Blitz/Rapid/Classical presets, and Custom minutes + increment seconds.
- Replaced move beeps with realistic procedural wooden chessboard acoustics (move, capture, castle, check, promotion) and a deep sub-bass hall-reverb "BRILLIANT!" celebration.
- Added an integrated YouTube & local audio Mini Music Player that stays active across Beranda, Papan, and Analisis without opening an external browser.

## 2.0.3

- Choosing Leela (Lc0) directly now pairs Reckless in the background so Leela's natural positional intuition gets Reckless-level tactical verification and win-guarding.
- Trained Nakamura style taste weights on 4,296 Stockfish-evaluated positions across 80,744 Hikaru Nakamura games (PGN Mentor OTB + 157 months of official Chess.com Hikaru archives).
- Bundled 1,458,379 Nakamura moves across 565,093 positions and wired the full sharded game corpus into all non-Maksimal Nakamura levels and Adaptive slip taste.

## 2.0.2

- The Adaptif level varies much more: in the first twenty moves it draws among moves about as good as the best one, and moves from earlier games, old ones included, become rarer.
- Adaptif is less strong again and stays closer to the opponent: a slip that costs too much gives way to a milder one instead of the best move. Level games are still not given away.

## 2.0.1

- The Adaptif level no longer gives away level games: every move it advises is checked once more with a deeper search, and one that costs too much is replaced.
- It follows the opponent more closely: against loose play the advice loosens too and may give back part of a lead, but not the balance.
- New button "Jalankan langkah ini" in the advice panel plays the advised move with one press.
- The coach is more careful for the colour that has been doing clearly worse.

## 2.0.0

- New name: Pion is now Crescendo, with a new icon. Installed copies update themselves; games and settings stay.
- The coach learns from earlier games: failed moves are not repeated, and the phase that lost a game gets more care.
- History dialog with accuracy per phase and all earlier games.
- The Windows app saves every finished game as PGN in `Documents\Crescendo\Games`.
- PGN files carry date, players, result and, after a review, evaluations.
- The Adaptif level is less accurate, about 83% against ordinary opponents, and spreads small slips over the game instead of one big one in the opening.

## 1.1.0

- Five engines, the Otomatis engine choice, the Heaven level, Tal's complete games, and a settings page.

## 1.0.0

- First Windows app with automatic updates.
