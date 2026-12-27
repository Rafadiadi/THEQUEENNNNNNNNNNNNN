# How Crescendo works

Everything runs on the player's device. `dist/` is the complete website, without a build step; `desktop/` packs the same files into a Windows app. Names that start with `pion-` in the browser storage come from the earlier name of the project and are kept so that nobody loses their games.

| Part | Files |
| --- | --- |
| Page and game flow | `dist/app.js`, `dist/index.html`, `dist/settings.js` |
| Engines (UCI over Web Workers) | `dist/engine.js`, `dist/engines.js`, `dist/auto-engine.js`, `dist/council.js`, `dist/vendor/*` |
| Live advice | `dist/hints.js`, `dist/pace.js`, `dist/humanize.js` |
| Playing styles | `dist/tal.js`, `dist/nakamura.js`, `dist/petrosian.js`, `dist/counterplay.js`, `dist/sacrifice.js` |
| Learning and history | `dist/experience.js`, `dist/history-view.js`, `dist/games.js`, `dist/line-memory.js` |
| Board | `dist/board3d.js` |

## Learning from earlier games

`dist/experience.js` learns once from every finished, reviewed or abandoned game of at least ten plies. No network is trained: two kinds of facts are kept in the browser storage.

1. **Lessons.** A move that cost nine points of winning chance or more is stored with its position and the better move. When the position returns, the coach drops that move from its candidates, unless today's search finds it better than everything else by more than 60 centipawns or sees a mate.
2. **Care per phase.** When points were lost, the phase (opening, middlegame, endgame) that gave away the most gets more care, from 0 to 3. Its accuracy target rises by four points per step and its deliberate slips become smaller. The other phases pay for it with a lower target, so the average of the whole game stays about the same. Good games lower the care again.

Heaven, Maksimal and the deliberately weakened side ignore this. After a review the stronger evaluations of the review are used; otherwise the coach's own searches during the game are.

## Play modes

**Lawan bot** gives one color to the player and the other to Reckless at the selected bot level: Santai (Level 1), Menengah (Level 2), Menantang (Level 3), or Maksimal (Level 4, Skill Level 20, up to depth 20 or 1200ms). Choosing Santai recommendations never weakens a bot set to Maksimal.

## 4-Level Human-like Play + Adaptive Mode (`dist/humanize.js`)

Both **Lawan bot** and **Rekomendasi langkah (`LiveCoach`)** support 4 base levels plus an **Adaptif** human mode:
- **Santai (Level 1)**: Most frequent `miss` (55–114 cp) and `bad` (115–280 cp) moves, bounded at 280 cp max loss with short cooldowns (1–2 turns).
- **Menengah (Level 2)**: Fewer errors (45–190 cp loss) with longer cooldowns (2–3 turns).
- **Menantang (Level 3)**: More consistent (30–125 cp loss, rare `bad` slips) with 3–5 turn cooldowns.
- **Maksimal (Level 4)**: Adds zero intentional mistakes and preserves the engine's final move.
- **Adaptif (`adaptive`)**: Recommendations measure the opponent's accuracy during the game (`rivalAccuracy` in `dist/pace.js`) and move their own target with it, in every playing style: a little stronger against accurate play or while there is no lead, looser against weak play. The reasons do not add up. Without a clear lead the slips are small and spread over the whole game (`adaptiveFloor`), because one big slip in the opening would decide it. In fourteen simulated games of 64 plies the average was 83% in the ten games against opponents below 90%, and 90% in the four against stronger ones. The accuracies of both players are tied together: whoever stays far below a nearly perfect opponent is lost after a few moves, and in a lost position almost every move counts as accurate. Won positions and forced mates are protected as at the Sacrifice level. The bot's Adaptif level still switches between `0`, `5`, `12`, and `20` per position.

**Kontrol penuh** lets the player move both colors in legal turn order, with no automatic opponent moves. Suggestions follow the side to move. Undo removes one ply. The review reports White/Black accuracy and PGN exports identify both colors as player controlled. Both modes support FEN/PGN import and promotion for either color.

The mode picker can change the current session without resetting the board. Switching to a bot gives the current side to move to the player. Any pending reply from the prior mode is ignored. The mode is saved with the session.

`node tests/modes-check.mjs` exercises the app's DOM handlers with controlled engine replies, covering both colors, undo, black promotion, maximum bot strength with casual hints, a late bot reply after switching mode, analysis labels, and PGN export. It is a DOM integration check, not a visual browser test.

### Sacrifice recommendations and game data

Recommendations use the `sacrifice-coach` profile and aim for an average accuracy in the eighties (`dist/pace.js`). The coach grades the moves really played with its own searches; when the average runs above the target it recommends a weaker move, names it as deliberate and shows the engine's move. It never does so when the result would leave the player clearly worse. A deeper search looks for wins first: a forced mate it finds is always played, and with an advantage of five pawns or more the advised move is searched again and must keep at least four. Smaller advantages may be given back. Sacrifices within 100 centipawns of the best move get two deeper searches (`SacrificeJudge` in `dist/sacrifice.js`, up to three candidates per position); a confirmed one is always advised. The same judge checks real sacrifices played by either side and triggers the Brilliant animation. The Sacrifice bot keeps its own blunder-prone profile.

Sacrifice recommendations also read the game corpus (12 million position observations) and `dist/data/rare-moves.js`: 98,643 moves in 50,884 positions, extracted from 4.2 million Lichess games, that are rarely played yet score as well as the usual choice. A rarely chosen move that scores well gets a lift, a commonly played one a smaller lift; both rank below Tal's own book and only reorder moves within the evaluation budget. The coach draws at random among those moves, better ones more often: up to 90 centipawns below the best in equal or better positions, 25 when behind. Lines played in the first 40 plies of earlier games are remembered in the browser (`pion-sacrifice-lines`) and become less likely. The ordinary, slightly inaccurate choices prefer moves found in real games. The explanation shows how often the move was played. Few positions after the opening occur in the data, so later moves rest on the engine and Tal's style. The Sacrifice bot does not use this data. Every sacrifice within reach is checked with two deeper searches (`SacrificeJudge` in `dist/sacrifice.js`) and always advised when it holds. The same check runs after each move by either side and starts the Brilliant animation (`celebrate` in `dist/board3d.js`).

## Live recommendations

Suggestions are enabled by default and refresh at the beginning of the player's turn, including after each bot reply, after undo, and after loading a position or saved game. The coach has its own Santai (Skill Level 0), Menengah (5), Menantang (12), and Maksimal (20) selector, independently of the maximum-strength bot opponent. Santai uses 350ms/depth 12; Maksimal uses 1200ms/depth 20. Both the selected level and the enabled preference persist in this browser. Reckless has no strength setting, so lower levels choose from its shallow candidates with a random handicap (`pickBySkill` in `dist/engine.js`); they are not a trained human imitation model. The panel shows SAN, source/destination squares, evaluation from White's perspective, and actual reached depth. Its arrow follows board orientation. A toggle saves the user's preference; selecting a suggestion only highlights the piece and never plays the move. Advice is hidden while viewing history, during the bot's turn, and after the session ends. Results from superseded positions or strength selections are ignored.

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

## 3D board

`dist/board3d.js` draws the board in WebGL with three.js 0.188 (`dist/vendor/three.min.js`, bundled with only the classes in use). The pieces are built in code, without model files. The 2D board stays underneath for the keyboard and screen readers, and replaces the 3D one when WebGL is missing. The choice is stored in `pion-board-view`.

## Mikhail Tal data

`scripts/learn-tal.mjs` reads the PGN Mentor archive (2,431 games) and writes `dist/data/tal-games.js` (every move Tal played, 86,860 moves in 70,823 positions) and `dist/tal-taste.js` (how much each kind of move attracted him compared with the other good moves). Where a position is not in the archive, the taste guides the choice. On 501 positions from games it did not learn from, the chooser picks Tal's real move about 44% of the time; the earlier hand-written rules reached 32%.

## Automatic engine

`dist/auto-engine.js` adds the choice **Otomatis**. Reckless starts, reviews the game and guards won positions; Obsidian, PlentyChess, Stockfish and Leela join as they load. `pickEngine` chooses one per turn from the position, the opponent's accuracy and the engines already used. Accuracy entries are aligned with each engine's own pace (`PACE`), so the average stays the same as with one engine.

## Heaven level

`dist/council.js`: all loaded engines search the position together, then the calculating engines search the position after each proposed move, and the best average winning chance is played. Proposals of Leela count, her numbers do not. When a mate is found the engines search again for a shorter one and keep to it. Choosing Heaven moves the engine choice to Otomatis, and the bot is never weakened at this level.
