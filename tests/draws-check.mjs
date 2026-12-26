import assert from 'node:assert/strict';
import { Chess } from '../dist/vendor/chess.js';
import { drawReason } from '../dist/draw-reason.js';

const repetition = new Chess();
for(const san of ['Nf3','Nf6','Ng1','Ng8','Nf3','Nf6','Ng1','Ng8']) repetition.move(san);
assert.equal(repetition.isThreefoldRepetition(), true);
assert.equal(new Chess(repetition.fen()).isThreefoldRepetition(), false, 'FEN alone cannot preserve repetition history');
assert.match(drawReason(repetition).title, /pengulangan/);
assert.match(drawReason(repetition).explanation, /tiga kali/);
assert.equal(drawReason(new Chess()), null, 'a normal live game is not a draw');
assert.match(drawReason(new Chess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).title, /pat/);
assert.match(drawReason(new Chess('7k/8/8/8/8/8/8/K7 w - - 0 1')).title, /materi/);
assert.match(drawReason(new Chess('7k/8/8/8/8/8/8/KR6 w - - 100 51')).title, /50 langkah/);
assert.equal(drawReason(new Chess('7k/6Q1/5K2/8/8/8/8/8 b - - 0 1')), null, 'checkmate must never be labeled as a draw');
console.log('PASS: repetition history matters; draw causes distinguish repetition, stalemate, insufficient material and fifty moves.');
