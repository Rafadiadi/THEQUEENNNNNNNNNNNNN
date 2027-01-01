import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Chess } from '../dist/vendor/chess.js';
import { Engine } from '../dist/engine.js';
import { LiveCoach } from '../dist/hints.js';
import { chooseTal, talHistory } from '../dist/tal.js';
import { AccuracyPace, adaptiveTarget, easeOff, rivalAccuracy } from '../dist/pace.js';
import { LEVEL_PROFILES, MistakeTracker, chooseHumanMove } from '../dist/humanize.js';
import { moveAccuracy } from '../dist/analysis.js';

function createRng(seed = 1960) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 1. Every move of 2,431 Mikhail Tal games, not only the opening.
const book = (await import('../dist/data/tal-games.js')).default;
assert.ok(Object.keys(book).length > 60000, 'Tal archive covers whole games');
const klasup = new Chess(); // Klasup - Tal, Riga 1952
for (const san of 'd4 Nf6 c4 e6 Nf3 d5 Nc3 c6 e3 Nbd7 Bd3 Bb4 a3 Ba5 O-O O-O Ne5 Nxe5 dxe5 dxc4 Bxc4 Nd7 f4 Qe7 b4 Bb6 Qb3 f6 Bxe6+ Kh8 Ne4 fxe5 Kh1 exf4 exf4 Nf6 Ng5'.split(' ')) klasup.move(san);
assert.deepEqual(await talHistory(klasup.fen()), [['f6e4', 1]], 'move 19 of a real game is known');
const startFen = new Chess().fen();
const talWhite = chooseTal(startFen, {
  bestmove: 'd2d4',
  cp: 25,
  depth: 12,
  candidates: [
    { move: 'd2d4', cp: 25, mate: null, depth: 12 },
    { move: 'e2e4', cp: 22, mate: null, depth: 12 },
    { move: 'g1f3', cp: 18, mate: null, depth: 12 },
  ],
}, { skill: 20, ply: 0, history: await talHistory(startFen) });
assert.equal(talWhite.uci, 'e2e4', 'Tal overwhelmingly favors 1.e4 as White');
assert.match(talWhite.reason, /Mikhail Tal/);

const afterE4 = new Chess();
afterE4.move('e4');
const talVsE4 = chooseTal(afterE4.fen(), {
  bestmove: 'e7e5',
  cp: -20,
  depth: 12,
  candidates: [
    { move: 'e7e5', cp: -20, mate: null, depth: 12 },
    { move: 'c7c5', cp: -22, mate: null, depth: 12 },
  ],
}, { skill: 20, ply: 1, history: await talHistory(afterE4.fen()) });
assert.equal(talVsE4.uci, 'c7c5', 'Tal overwhelmingly favors Sicilian 1...c5 vs 1.e4');

// 2. Tactical sacrifice preference (Greek Gift Bxh7+ style / smashing king shelter).
const attackFen = 'r1bq1rk1/pppn1ppp/4pn2/3p4/1bPP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 7';
const sacPick = chooseTal(attackFen, {
  bestmove: 'e1g1',
  cp: 35,
  depth: 14,
  candidates: [
    { move: 'e1g1', cp: 35, mate: null, depth: 14 },
    { move: 'd3h7', cp: 15, mate: null, depth: 14 }, // piece sacrifice Bxh7+!
  ],
}, { skill: 20, ply: 12 });
assert.equal(sacPick.uci, 'd3h7', 'Tal prefers tactical king-shelter sacrifice within budget');
assert.equal(sacPick.sacrifice, 'piece');
assert.match(sacPick.reason, /Pengorbanan perwira khas Tal/);

// 3. Sacrifice level ('sacrifice'): no move-1 suicide, unpredictable blunders when equal (<=210 cp), focuses when trailing.
const sacTracker = new MistakeTracker();
const rng = createRng(1960);
const midFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 4 5';
const midCandidates = [
  { move: 'e1g1', cp: 40, mate: null, depth: 12 },
  { move: 'c2c3', cp: 10, mate: null, depth: 12 },    // 30 cp ordinary human move
  { move: 'h2h3', cp: -45, mate: null, depth: 12 },   // 85 cp passive miss
  { move: 'c4f7', cp: -55, mate: null, depth: 12 },   // 95 cp sacrificial miss
  { move: 'a2a3', cp: -120, mate: null, depth: 12 },  // 160 cp passive bad
  { move: 'f3g5', cp: -140, mate: null, depth: 12 },  // 180 cp aggressive bad
  { move: 'f3e5', cp: -220, mate: null, depth: 12 },  // 260 cp > maxLossCp (235, must never pick)
  { move: 'd1h5', cp: -500, mate: null, depth: 12 },  // 540 cp > maxLossCp (must never pick)
];
const mockMid = { bestmove: 'e1g1', cp: 40, mate: null, depth: 12, candidates: midCandidates };
assert.equal(chooseHumanMove(midFen, mockMid, { skill: 'sacrifice', ply: 1, rng: () => 0.01 }).mistakeType, 'none', 'must not blunder on opening ply < 4');
let miss = 0, bad = 0, none = 0, ordinary = 0, accSum = 0;
for (let step = 2; step < 152; step++) {
  const pick = chooseHumanMove(midFen, mockMid, { skill: 'sacrifice', ply: step * 2, tracker: sacTracker, rng, preferAggressive: true });
  assert.ok(pick.loss <= LEVEL_PROFILES.sacrifice.maxLossCp);
  assert.notEqual(pick.uci, 'f3e5', 'must not exceed 235 cp maxLossCp');
  assert.notEqual(pick.uci, 'd1h5', 'must not exceed maxLossCp');
  accSum += moveAccuracy(40, pick.cp, 'w').accuracy;
  if (pick.mistakeType === 'miss') miss++;
  else if (pick.mistakeType === 'bad') bad++;
  else {
    none++;
    if (pick.loss > 0) ordinary++;
  }
}
const avgAcc = accSum / 150;
assert.ok(ordinary >= 20, `Sacrifice level must play ordinary non-top1 moves (got ordinary=${ordinary})`);
assert.ok(avgAcc >= 70 && avgAcc <= 88, `Sacrifice level average accuracy should stay human-like (got ${avgAcc.toFixed(1)}%)`);
assert.ok(bad >= 10 && miss >= 12, `Sacrifice level must blunder noticeably when equal (got miss=${miss}, bad=${bad}, none=${none})`);
// Trailing focus check: when behind (-180 cp), blunder rate drops sharply.
const behindMock = {
  bestmove: 'e1g1', cp: -180, mate: null, depth: 12,
  candidates: [
    { move: 'e1g1', cp: -180, mate: null, depth: 12 },
    { move: 'c4f7', cp: -265, mate: null, depth: 12 },
    { move: 'f3g5', cp: -340, mate: null, depth: 12 },
  ],
};
let behindMistakes = 0;
const behindTracker = new MistakeTracker();
const behindRng = createRng(777);
for (let step = 2; step < 102; step++) {
  const p = chooseHumanMove(midFen, behindMock, { skill: 'sacrifice', ply: step * 2, tracker: behindTracker, rng: behindRng });
  if (p.mistakeType !== 'none') behindMistakes++;
}
assert.ok(behindMistakes < 15, `Sacrifice level must focus up when trailing (got ${behindMistakes}/100 mistakes)`);
console.log(`PASS: Tal opening book, sacrifice preference, and Sacrifice level verified (150 turns: miss=${miss}, bad=${bad}, ordinary=${ordinary}, avgAcc=${avgAcc.toFixed(1)}%; trailing mistakes=${behindMistakes}/100).`);

// Leela's wins are looked after by another engine; the rest guard themselves.
const { findWin } = await import('../dist/pace.js');
const mateSeen = { search: async () => ({ bestmove: 'e1g1', cp: 100000, mate: 4, depth: 12 }) };
const blind = { search: async () => ({ bestmove: 'h2h3', cp: 90, mate: null, depth: 8 }), guard: async () => mateSeen };
assert.equal((await findWin(blind, midFen, { moves: ['a', 'b', 'c', 'd'] })).mate, 4, 'the guard finds the mate');
assert.equal(new Engine('reckless').guard().name, 'reckless');

// Adaptive follows the opponent: measured directly, and through our own turns.
const sofar = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4', 'g8f6'];
const at = (n, best, extra = []) => [sofar.slice(0, n), { candidates: [{ move: sofar[n] || 'd2d3', cp: best, mate: null }, ...extra] }];
const good = new AccuracyPace(), loose = new AccuracyPace();
for (const n of [0, 2, 4, 6]) { good.record(...at(n, 30)); loose.record(...at(n, 30 + n * 60)); }
const strongRival = rivalAccuracy(good, sofar), weakRival = rivalAccuracy(loose, sofar);
assert.equal(strongRival.count, 3);
assert.ok(strongRival.mean > 95 && weakRival.mean < strongRival.mean - 10, 'loose replies are noticed');
assert.ok(adaptiveTarget(75, strongRival) >= 75 && adaptiveTarget(75, weakRival) < adaptiveTarget(75, strongRival));
assert.ok(adaptiveTarget(75, { mean: 99, count: 40 }, { cp: 0, ply: 60 }) <= 77, 'never climbs out of the eighties');
assert.ok(adaptiveTarget(75, weakRival, { cp: 0, ply: 30 }) > adaptiveTarget(75, weakRival, { cp: 300, ply: 30 }), 'no lead yet: play stronger');
for (const style of ['objective', 'counterattack', 'nakamura', 'petrosian', 'tal']) {
  const mate = { bestmove: 'e1g1', cp: 100000, mate: 3, depth: 20, candidates: [{ move: 'e1g1', cp: 100000, mate: 3, depth: 20 }, { move: 'h2h3', cp: 700, mate: null, depth: 20 }] };
  const adaptiveCoach = new LiveCoach({ search: async () => mate }, () => {}, { rng: () => 0.99 });
  await adaptiveCoach.update(midFen, { skill: 'adaptive', style, moves: sofar });
  assert.equal(adaptiveCoach.state.status, 'ready', adaptiveCoach.state.message);
  assert.equal(adaptiveCoach.state.move.lan, 'e1g1', style + ' keeps a forced mate');
}
console.log('PASS: Adaptive measures the opponent, adjusts the target and keeps forced mates in every style.');

// 4. LiveCoach integration + real Reckless WASM check.
const coach = new LiveCoach({ search: async () => mockMid }, () => {}, { rng: () => 0.02 });
await coach.update(midFen, { skill: 'sacrifice', style: 'tal', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6'] });
assert.equal(coach.state.status, 'ready');
assert.notEqual(coach.state.mistakeType, 'bad', 'recommendations never blunder on purpose, even on the unluckiest roll');
assert.ok(coach.state.loss <= LEVEL_PROFILES['sacrifice-coach'].maxLossCp, 'recommendations use the gentler coach profile');
assert.ok(coach.state.loss <= 100);
const roll = createRng(5), coachTracker = new MistakeTracker();
for (let ply = 4; ply < 400; ply += 2) {
  const behindPick = chooseHumanMove(midFen, behindMock, { skill: 'sacrifice-coach', ply, tracker: coachTracker, rng: roll });
  assert.equal(behindPick.uci, 'e1g1', 'advice is serious when behind');
}
// Every sound sacrifice is advised, but only after the deeper look agrees.
const giftFen = 'r1bq1rk1/pppn1ppp/4pn2/3p4/1bPP4/2NBPN2/PP3PPP/R1BQK2R w KQ - 0 7';
const gift = { bestmove: 'e1g1', cp: 35, mate: null, depth: 14, candidates: [{ move: 'e1g1', cp: 35, mate: null, depth: 14 }, { move: 'd3h7', cp: 25, mate: null, depth: 14 }] };
for (const [reply, expected] of [[-30, true], [250, false]]) {
  const engine = { search: async (fen, options) => options.multiPV ? gift : fen === giftFen ? { cp: 35 } : { cp: reply } };
  const giftCoach = new LiveCoach(engine, () => {}, { rng: () => 0.99 });
  await giftCoach.update(giftFen, { skill: 'sacrifice', style: 'tal', moves: Array(12).fill('a') });
  assert.equal(giftCoach.state.status, 'ready', giftCoach.state.message);
  assert.equal(giftCoach.state.brilliant, expected);
  assert.equal(giftCoach.state.move.san, expected ? 'Bxh7+' : 'O-O');
}
console.log('PASS: Sacrifice advice takes every confirmed sacrifice, rejects refuted ones, and stays serious when behind.');

// 5. Game data steers the Sacrifice recommendations, but only among moves the engine accepts.
const quietFen = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
const line = (move, cp) => ({ move, cp, mate: null, depth: 12 });
const quiet = { bestmove: 'a2a3', cp: 30, mate: null, depth: 12, candidates: [line('a2a3', 30), line('h2h3', 25), line('a1b1', -90)] };
const data = (entries, rare = []) => ({ status: 'ready', entries, totals: [0, 0, 0, 0], rare });
const without = chooseTal(quietFen, quiet, { skill: 'sacrifice', ply: 30 }).uci;
const other = ['a2a3', 'h2h3'].find(move => move !== without);
const surprise = chooseTal(quietFen, quiet, { skill: 'sacrifice', ply: 30, corpus: data([], [other]) });
assert.equal(surprise.uci, other, 'a rare successful move is lifted');
assert.match(surprise.reason, /kejutan/);
assert.notEqual(chooseTal(quietFen, quiet, { skill: 'sacrifice', ply: 30, corpus: data([['a1b1', 0, 0, 0, 900]], ['a1b1']) }).uci, 'a1b1', 'data never excuses a move outside the budget');
const dataCoach = new LiveCoach({ search: async () => quiet }, () => {}, { rng: () => 0.99, corpus: { lookup: async () => data([[other, 0, 10, 20, 970]]) } });
await dataCoach.update(quietFen, { skill: 'sacrifice', style: 'tal', moves: Array(30).fill('a') });
assert.equal(dataCoach.state.status, 'ready');
if (dataCoach.state.move.from + dataCoach.state.move.to === other) assert.match(dataCoach.state.reason, /1\.000 dari 1\.000/);
const offline = new LiveCoach({ search: async () => quiet }, () => {}, { rng: () => 0.99, corpus: { lookup: async () => ({ status: 'unavailable', entries: [], totals: [0, 0, 0, 0] }) } });
await offline.update(quietFen, { skill: 'sacrifice', style: 'tal', moves: Array(30).fill('a') });
assert.equal(offline.state.status, 'ready', 'advice still works without the data');
console.log('PASS: game data steers Sacrifice advice within the evaluation budget.');

// 6. The pace: weaker advice above the target, strong advice below it or in a bad position.
const paced = cps => ({ bestmove: 'e1g1', cp: cps[0], mate: null, candidates: ['e1g1', 'c2c3', 'h2h3', 'a2a3'].map((move, i) => line(move, cps[i])) });
const fair = paced([40, 20, -60, -120]);
assert.equal(easeOff(midFen, fair, { mean: 80, count: 10 }, { target: 83 }), null);
const eased = easeOff(midFen, fair, { mean: 95, count: 10 }, { target: 83, rng: () => 0.5 });
assert.ok(eased.loss >= 60 && eased.cp >= -150, JSON.stringify(eased));
assert.match(eased.reason, /Sengaja.*Langkah engine: O-O/);
assert.equal(easeOff(midFen, paced([-160, -170, -260, -400]), { mean: 95, count: 10 }, { target: 83 }), null, 'serious when behind');
const pace = new AccuracyPace();
pace.record([], fair); pace.record(['e1g1', 'x'], fair);
assert.equal(Math.round(pace.average(['e1g1', 'x', 'e1g1', 'x']).mean), 100);
assert.ok(pace.average(['e1g1', 'x', 'a2a3', 'x']).mean < 90, 'the move really played counts, not the advice');
assert.equal(pace.average(['c2c3', 'x', 'a2a3', 'x']).count, 1, 'another line does not count');
console.log('PASS: Sacrifice advice steers the average accuracy and stays serious when behind.');

// 7. Variety: equal positions give several different moves, used ones become rarer, bad ones never appear.
const wide = { ...quiet, candidates: [line('a2a3', 30), line('h2h3', 25), line('f1c4', 20), line('b1c3', 10), line('d2d4', 5), line('a1b1', -90)] };
const draw = (used, seed) => {
  const random = createRng(seed), counts = {};
  for (let i = 0; i < 400; i++) {
    const { uci } = chooseTal(quietFen, wide, { skill: 'sacrifice', ply: 30, variety: { rng: random, budget: 90, spread: 2, used } });
    counts[uci] = (counts[uci] || 0) + 1;
  }
  return counts;
};
const fresh = draw(() => 0, 7), favourite = Object.keys(fresh).sort((a, b) => fresh[b] - fresh[a])[0];
assert.ok(Object.keys(fresh).length >= 4, JSON.stringify(fresh));
assert.equal(fresh.a1b1, undefined, 'variety stays inside the budget');
assert.ok((draw(move => (move === favourite ? 3 : 0), 7)[favourite] || 0) < fresh[favourite] * 0.6, 'a move used before becomes rarer');
const lineCoach = new LiveCoach({ search: async () => wide }, () => {}, { corpus: { lookup: async () => data([]) } });
const context = { skill: 'sacrifice', style: 'tal', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6'] };
await lineCoach.update(quietFen, context);
lineCoach.clear();
await lineCoach.update(quietFen, context);
assert.equal(lineCoach.lineMemory.played.get('e2e4 e7e5 g1f3'), 1, 'asking twice for one position counts once');
console.log('PASS: Sacrifice advice varies between games and avoids lines already used.');

// Adaptive remembers its lines too.
const { freshMove } = await import('../dist/line-memory.js');
const spread = used => {
  const random = createRng(11), counts = {};
  for (let i = 0; i < 400; i++) { const move = freshMove(wide, 'a2a3', used, random)?.move ?? 'a2a3'; counts[move] = (counts[move] || 0) + 1; }
  return counts;
};
const open = spread(() => 0);
assert.equal(Object.keys(open).length, 5, 'every move about as good appears');
assert.equal(open.a1b1, undefined, 'a clearly worse one never does');
assert.ok(spread(move => (move === 'a2a3' ? 2 : 0)).a2a3 < open.a2a3 * 0.5, 'a move used before becomes rarer');
const { LineMemory } = await import('../dist/line-memory.js');
const past = new LineMemory();
past.seed([{ pgn: '1. e4 c5 2. Nf3 d6 *', color: 'w' }, { pgn: '1. e4 e5 *', color: 'w' }, { pgn: '1. e4 c5 *', color: 'b' }, { pgn: 'rusak (', color: 'w' }]);
assert.deepEqual([...past.played], [['e2e4', 2], ['e2e4 c7c5 g1f3', 1], ['e2e4 c7c5', 1]], 'old games count for the colour that was played');
past.seed([{ pgn: '1. e4 *', color: 'w' }]);
assert.equal(past.played.get('e2e4'), 2, 'only once');
assert.equal(freshMove({ ...wide, mate: 3 }, 'a2a3', () => 0), null, 'a mate is not varied');
const adaptiveLines = new LiveCoach({ search: async () => wide }, () => {}, { corpus: { lookup: async () => data([]) } });
await adaptiveLines.update(quietFen, { ...context, skill: 'adaptive' });
assert.equal(adaptiveLines.state.status, 'ready', adaptiveLines.state.message);
assert.equal(adaptiveLines.lineMemory.played.get('e2e4 e7e5 g1f3'), 1);
console.log('PASS: Adaptive avoids repeating lines from earlier games.');

// 8. A won position stays won. Move 46 of a real game: Rf8 mates in four, g3 only draws.
const wonFen = 'B6k/4Q1b1/6p1/1b2p2p/4N2P/3pn3/1P3RPK/4q3 w - - 4 46';
const wonWide = { bestmove: 'e4f6', cp: 263, mate: null, depth: 9, candidates: [line('e4f6', 263), line('g2g3', 20), line('a8d5', 230)] };
const wonCoach = (deep, reply) => new LiveCoach({ search: async (fen, options) => (options.multiPV ? wonWide : fen === wonFen ? deep : { cp: reply }) }, () => {}, { rng: createRng(3), corpus: { lookup: async () => data([]) } });
const wonContext = { skill: 'sacrifice', style: 'tal', moves: Array(90).fill('a') };
for (const [deep, reply, expected] of [[{ bestmove: 'f2f8', cp: 100000, mate: 4 }, 0, 'f2f8'], [{ bestmove: 'e4f6', cp: 500, mate: null }, 0, 'e4f6']]) {
  const winner = wonCoach(deep, reply);
  winner.pace.average = () => ({ mean: 99, count: 20 });
  for (let i = 0; i < 20; i++) {
    winner.clear();
    await winner.update(wonFen, wonContext);
    assert.equal(winner.state.status, 'ready', winner.state.message);
    assert.equal(winner.state.move.from + winner.state.move.to, expected);
  }
}
assert.equal(easeOff(wonFen, { ...wonWide, mate: 6 }, { mean: 99, count: 20 }), null, 'no forced mate is given away');
console.log('PASS: Sacrifice advice never gives away a forced mate or a won position.');

let child;
globalThis.Worker = class {
  constructor() {
    child = this.child = spawn(process.execPath, ['tests/engine-cli.mjs']);
    let buffer = '';
    this.child.stdout.on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const data = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        this.onmessage?.({ data });
      }
    });
    this.child.on('error', error => this.onerror?.(error));
  }
  postMessage(command) { this.child.stdin.write(command + '\n'); }
  terminate() { this.child.kill(); }
};
try {
  const engine = new Engine();
  await engine.init();
  const actual = await engine.search(attackFen, { skill: 20, time: 500, depth: 12, multiPV: 5 });
  const picked = chooseTal(attackFen, actual, { skill: 20, ply: 12 });
  const legal = new Chess(attackFen).move({ from: picked.uci.slice(0, 2), to: picked.uci.slice(2, 4), promotion: picked.uci[4] || 'q' });
  assert.ok(legal);
  assert.ok(picked.loss <= 45);
  console.log(`PASS: real Reckless Mikhail Tal advice ${legal.san} (-${picked.loss} cp) is legal.`);
} finally {
  child?.kill();
}
