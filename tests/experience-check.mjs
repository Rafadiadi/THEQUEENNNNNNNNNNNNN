import assert from 'node:assert/strict';
import { Chess } from '../dist/vendor/chess.js';
import { Experience, turnsFromReview } from '../dist/experience.js';
import { AccuracyPace, easeOff } from '../dist/pace.js';
import { LiveCoach } from '../dist/hints.js';

const storage = { data: {}, getItem(key) { return this.data[key] ?? null; }, setItem(key, value) { this.data[key] = value; } };
// A rook endgame that was fine until 33. Rb5 (from a real training game).
const endgame = '3r2r1/pk5p/1p2N2p/5p2/7b/5P1P/P2r1P2/1RR2K2 w - - 0 33';
const turn = (after, before = -160) => ({ ply: 64, fen: endgame, played: 'b1b5', best: 'e6d8', before, after });

const experience = new Experience(storage);
const entry = experience.learn({ id: 'game-1', turns: [turn(-592)], result: 0 });
assert.equal(entry.worst.phase, 'endgame');
assert.equal(entry.lessons, 1);
assert.equal(experience.care.endgame, 1, 'the phase that cost the game gets more care');
assert.equal(experience.learn({ id: 'game-1', turns: [turn(-592)], result: 0 }), null, 'one game teaches once');

const candidate = (move, cp) => ({ move, cp, mate: null, depth: 12 });
const search = { bestmove: 'b1b5', cp: 20, mate: null, depth: 12, candidates: [candidate('b1b5', 20), candidate('e6d8', 5), candidate('b1b4', -60)] };
const recalled = experience.recall(endgame, search);
assert.equal(recalled.bestmove, 'e6d8', 'the move that failed is not repeated');
assert.ok(!recalled.candidates.some(item => item.move === 'b1b5'));
const clear = { ...search, cp: 300, candidates: [candidate('b1b5', 300), candidate('e6d8', 5)] };
assert.equal(experience.recall(endgame, clear), clear, 'a clearly best move stays allowed');
const mate = { ...search, mate: 2 };
assert.equal(experience.recall(endgame, mate), mate, 'a mate is never dropped');

// The next game is calmer in the endgame and freer elsewhere.
assert.ok(experience.focus('endgame').shift > 0 && experience.focus('opening').shift < 0);
const wide = { bestmove: 'e2e4', cp: 60, mate: null, depth: 12, candidates: [candidate('e2e4', 60), candidate('d2d4', 10), candidate('a2a3', -60), candidate('h2h4', -110), candidate('g2g4', -160)] };
const start = new Chess().fen(), worstSlip = focus => { let most = 0; for (let i = 0; i < 60; i++) most = Math.max(most, easeOff(start, wide, { mean: 96, count: 9 }, { target: 75 + focus.shift, weakest: focus.weakest, floor: focus.floor, rng: () => (i + 0.5) / 60 })?.loss ?? 0); return most; };
experience.learn({ id: 'game-2', turns: [turn(-592)], result: 0 });
assert.ok(worstSlip(experience.focus('endgame')) < worstSlip(new Experience().focus('endgame')), 'slips shrink in the careful phase');
for (let i = 0; i < 12; i++) experience.learn({ id: `win-${i}`, turns: [turn(-160)], result: 1 });
assert.equal(experience.care.endgame, 0, 'care fades after good games');

// Stored, restored, and safe with damaged data.
assert.equal(new Experience(storage).lessons.size, 1);
storage.data.broken = '{"lessons":[["x",5]],"games":[null,{}],"care":{"endgame":99}}';
const repaired = new Experience(storage, 'broken');
assert.deepEqual([repaired.lessons.size, repaired.games.length, repaired.care.endgame], [0, 0, 3]);
console.log('PASS: a lost endgame teaches the position and the phase, and good games relax it.');

// The coach records its own turns, learns from them and uses them next time.
const game = new Chess(), moves = [];
const fens = [game.fen()];
const pace = new AccuracyPace();
for (const [move, best] of [['e2e4', 30], ['e7e5', -30], ['e1e2', 30]]) { pace.record(moves, { bestmove: 'g1f3', candidates: [candidate('g1f3', best), candidate('e2e4', best), candidate('e1e2', best - 200)] }); game.move(move); moves.push(move); fens.push(game.fen()); }
const own = pace.turns(moves, fens, 'w');
assert.deepEqual(own.map(({ played, before, after }) => [played, before, after]), [['e2e4', 30, 30], ['e1e2', 30, -170]]);
const taught = new Experience(); taught.learn({ id: 'x', turns: own, result: 0 });
const coach = new LiveCoach({ search: async () => ({ bestmove: 'e1e2', cp: 40, mate: null, depth: 12, candidates: [candidate('e1e2', 40), candidate('g1f3', 30)] }) }, () => {}, { experience: taught, corpus: { lookup: async () => ({ status: 'ready', entries: [], totals: [0, 0, 0, 0] }) }, rng: () => 0.99 });
await coach.update(fens[2], { skill: 'adaptive', style: 'nakamura', moves: moves.slice(0, 2), initialFen: fens[0] });
assert.equal(coach.state.move?.lan, 'g1f3', coach.state.message);
assert.match(coach.state.reason, /dulu gagal/);
const review = turnsFromReview(game.history({ verbose: true }), [{ white: 20, bestmove: 'e2e4' }, { white: 20 }, { white: 25, bestmove: 'g1f3' }, { white: -160 }], 'w');
assert.deepEqual(review.map(item => [item.before, item.after]), [[20, 20], [25, -160]]);
console.log('PASS: the coach avoids a move that failed in an earlier game.');

// The Adaptive level never throws a level game away: a move that looks fine to
// the wide search but loses a piece is replaced, one that costs little stays.
const { allowedLoss, isSafe, looseness } = await import('../dist/pace.js');
const quietFen = 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
const answers = cp => ({ search: async () => ({ bestmove: 'a7a6', cp, mate: null, depth: 18 }) });
const even = { bestmove: 'e1g1', cp: 20, mate: null, depth: 20 }, setting = { initialFen: quietFen, moves: [] };
assert.equal(await isSafe(answers(300), quietFen, 'f3e5', even, setting), false, 'losing a piece is refused');
assert.equal(await isSafe(answers(10), quietFen, 'd2d3', even, setting), true, 'a small step is allowed');
assert.equal(await isSafe(answers(300), quietFen, 'e1g1', even, setting), true, 'the best move needs no check');
assert.ok(allowedLoss(50, 3) < allowedLoss(50, 0) && allowedLoss(45) < allowedLoss(50), 'stricter with care and when behind');

// Against loose play a lead may shrink, but a level game still stays level.
const weak = looseness({ mean: 74, count: 10 });
assert.equal(weak, 1); assert.equal(looseness({ mean: 95, count: 10 }), 0); assert.equal(looseness({ mean: null, count: 0 }), 0);
assert.ok(allowedLoss(85, 0, weak) > 1.4 * allowedLoss(85, 0, 0));
for (let before = 45; before <= 100; before++) assert.ok(before - allowedLoss(before, 0, weak) >= 42, 'never from safe to lost');

// Only the colour that does clearly worse gets extra care.
const sided = new Experience();
sided.games = Array.from({ length: 10 }, (_, i) => ({ color: i % 2 ? 'w' : 'b', accuracy: i % 2 ? 86 : 94 }));
assert.ok(sided.focus('opening', 'w').care > sided.focus('opening', 'b').care);
assert.equal(sided.handicap('b'), 0);
sided.games.length = 5;
assert.equal(sided.handicap('w'), 0, 'too few games say nothing');
console.log('PASS: Adaptive refuses costly slips and is more careful with the weaker colour.');
