import assert from 'node:assert/strict';
import { Chess } from '../dist/vendor/chess.js';
import { buildPgn, fileName, resultOf } from '../dist/games.js';

const date = new Date(2026, 11, 27, 9, 5, 3);
const mate = new Chess();
for (const move of ['f3', 'e5', 'g4', 'Qh4#']) mate.move(move);
const evaluations = [20, -60, -40, -99990, -100000].map(white => ({ white }));
const pgn = buildPgn(mate, { white: 'Kamu', black: 'Reckless "x"\nMaksimal', date, analysis: { evaluations } });
assert.match(pgn, /\[Date "2026\.12\.27"\]/);
assert.match(pgn, /\[Result "0-1"\]/);
assert.match(pgn, /\[%eval -0\.60\]/);
assert.match(pgn, /\[%eval -99\.90\]/);
const again = new Chess(); again.loadPgn(pgn);
assert.deepEqual(again.history(), mate.history(), 'the file loads again');
assert.equal(again.getHeaders().White, 'Kamu');

// A game from a set-up position keeps its start.
const start = '8/8/8/4k3/8/4K3/4P3/8 w - - 0 1', ending = new Chess(start);
ending.move('Kd3');
const copy = new Chess(); copy.loadPgn(buildPgn(ending, { white: 'a', black: 'b', date }));
assert.equal(copy.fen(), ending.fen());
assert.equal(resultOf(ending), '*');

// Names the desktop app accepts (see plain_name in main.rs).
for (const result of ['1-0', '0-1', '1/2-1/2', '*']) assert.match(fileName({ white: 'Kamu', black: 'Leela (Menengah)', date, result }), /^[\w.-]{1,120}\.pgn$/);
assert.equal(fileName({ white: 'Kamu', black: '../..', date, result: '1/2-1/2' }), '2026-12-27_090503_Kamu-vs-Pemain_remis.pgn');
console.log('PASS: finished games become complete PGN files that load again, with safe file names.');
