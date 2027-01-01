# Changelog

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
