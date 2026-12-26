import assert from 'node:assert/strict';
import { Chess } from '../dist/vendor/chess.js';
import { matchPieces, parsePlacement } from '../dist/board3d.js';

// Follows a game the way the 3D board does and checks it always ends on the real position.
function follow(moves, fen) {
  const game = fen ? new Chess(fen) : new Chess();
  let before = parsePlacement(game.fen()), result;
  for (const san of moves) {
    const last = game.move(san), after = parsePlacement(game.fen());
    result = matchPieces(before, after, last);
    const board = new Map(before);
    for (const square of result.removed) board.delete(square);
    const lifted = result.moves.map(([from, to]) => [to, board.get(from)]);
    for (const [from] of result.moves) board.delete(from);
    for (const [square, code] of [...lifted, ...result.added]) board.set(square, code);
    assert.deepEqual([...board].sort(), [...after].sort(), san);
    before = after;
  }
  return result;
}
assert.equal(parsePlacement(new Chess().fen()).get('e1'), 'wk');
assert.deepEqual(follow(['e4']).moves, [['e2', 'e4']]);
assert.deepEqual(follow(['e4', 'd5', 'exd5']), { moves: [['e4', 'd5']], added: [], removed: ['d5'] });
assert.deepEqual(follow(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O']).moves.sort(), [['e1', 'g1'], ['h1', 'f1']]);
assert.deepEqual(follow(['e4', 'a6', 'e5', 'd5', 'exd6']), { moves: [['e5', 'd6']], added: [], removed: ['d5'] });
const promotion = follow(['a8=Q'], '7k/P7/8/8/8/8/8/7K w - - 0 1');
assert.deepEqual([promotion.added, promotion.removed], [[['a8', 'wq']], ['a7']]);
console.log('PASS: 3D pieces follow moves, captures, castling, en passant and promotion.');

// The square of a checked king shares its class name with nothing else, so a
// settings rule can never push the 2D board out of line.
const { readFileSync } = await import('node:fs');
const css = readFileSync(new URL('../dist/style.css', import.meta.url), 'utf8');
for (const name of ['check', 'last', 'selected', 'suggested', 'dark', 'dragging']) {
  assert.doesNotMatch(css, new RegExp(`(^|[},])\\s*\\.${name}\\s*[{,]`, 'm'), `.${name} must be scoped`);
}
console.log('PASS: board square styles do not collide with other parts of the page.');
