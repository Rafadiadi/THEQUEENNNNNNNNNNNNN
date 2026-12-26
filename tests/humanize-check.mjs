import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Chess } from '../dist/vendor/chess.js';
import { Engine } from '../dist/engine.js';
import { LiveCoach } from '../dist/hints.js';
import { LEVEL_PROFILES, MistakeTracker, chooseHumanMove, chooseWorstMove, resolveAdaptiveSkill } from '../dist/humanize.js';

function createRng(seed = 1337) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// 1. Controlled candidates across all 4 levels: error rates, loss bounds, cooldowns, and Maksimal purity.
const ruyFen = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4';
const ruyCandidates = [
  { move: 'b5a4', cp: 40, mate: null, depth: 12 },   // best (0 loss)
  { move: 'b5c6', cp: 30, mate: null, depth: 12 },   // 10 cp
  { move: 'e1g1', cp: 25, mate: null, depth: 12 },   // 15 cp
  { move: 'c2c3', cp: -25, mate: null, depth: 12 },  // 65 cp (miss)
  { move: 'h2h3', cp: -55, mate: null, depth: 12 },  // 95 cp (miss)
  { move: 'a2a3', cp: -95, mate: null, depth: 12 },  // 135 cp (bad)
  { move: 'g2g4', cp: -180, mate: null, depth: 12 }, // 220 cp (bad, beyond Menengah/Menantang)
  { move: 'd1e2', cp: -450, mate: null, depth: 12 }, // 490 cp (excessive, must NEVER be picked)
];
const mockResult = { bestmove: 'b5a4', cp: 40, mate: null, depth: 12, candidates: ruyCandidates };

function simulateLevel(skill, turns = 200) {
  const tracker = new MistakeTracker();
  const rng = createRng(4242 + skill);
  const stats = { miss: 0, bad: 0, none: 0, maxLoss: 0, minGap: Infinity };
  let lastMistakeStep = -Infinity;

  for (let step = 0; step < turns; step++) {
    const ply = step * 2;
    const picked = chooseHumanMove(ruyFen, mockResult, { skill, ply, tracker, rng });
    stats[picked.mistakeType]++;
    stats.maxLoss = Math.max(stats.maxLoss, picked.loss);
    assert.ok(picked.loss <= LEVEL_PROFILES[skill].maxLossCp, `skill ${skill} exceeded maxLossCp: ${picked.loss}`);
    assert.notEqual(picked.uci, 'd1e2', 'excessive blunder beyond budget must never be selected');
    if (picked.mistakeType !== 'none') {
      const gap = step - lastMistakeStep - 1;
      stats.minGap = Math.min(stats.minGap, gap);
      lastMistakeStep = step;
    }
  }
  return stats;
}

const santai = simulateLevel(0);
const menengah = simulateLevel(5);
const menantang = simulateLevel(12);
const maksimal = simulateLevel(20);

assert.ok(santai.miss > 0 && santai.bad > 0, 'Santai must produce both miss and bad moves');
assert.ok(santai.miss + santai.bad > menengah.miss + menengah.bad, 'Santai must make mistakes more often than Menengah');
assert.ok(santai.bad > menengah.bad, 'Santai must make bad moves more often than Menengah');
assert.ok(menengah.miss + menengah.bad > menantang.miss + menantang.bad, 'Menengah must make mistakes more often than Menantang');
assert.ok(menantang.miss + menantang.bad > 0, 'Menantang still exhibits occasional human inaccuracies');
assert.equal(maksimal.miss, 0, 'Maksimal must never inject miss moves');
assert.equal(maksimal.bad, 0, 'Maksimal must never inject bad moves');
assert.equal(maksimal.maxLoss, 0, 'Maksimal must preserve engine evaluation');
assert.ok(santai.minGap >= LEVEL_PROFILES[0].cooldownMiss, 'Santai must respect cooldown between mistakes');
assert.ok(menengah.minGap >= LEVEL_PROFILES[5].cooldownMiss, 'Menengah must respect cooldown between mistakes');
assert.ok(menantang.minGap >= LEVEL_PROFILES[12].cooldownMiss, 'Menantang must respect cooldown between mistakes');
console.log(
  `PASS: 4-level distribution verified (200 turns) — Santai(miss=${santai.miss}, bad=${santai.bad}), Menengah(miss=${menengah.miss}, bad=${menengah.bad}), Menantang(miss=${menantang.miss}, bad=${menantang.bad}), Maksimal(miss=${maksimal.miss}, bad=${maksimal.bad}).`,
);

// 2. Cooldown enforcement and undo reset check.
const cdTracker = new MistakeTracker();
const forceBad = chooseHumanMove(ruyFen, mockResult, { skill: 0, ply: 4, tracker: cdTracker, rng: () => 0.05 });
assert.equal(forceBad.mistakeType, 'bad');
assert.equal(chooseHumanMove(ruyFen, mockResult, { skill: 0, ply: 6, tracker: cdTracker, rng: () => 0.05 }).mistakeType, 'none', 'cooldown ply+2 blocked');
assert.equal(chooseHumanMove(ruyFen, mockResult, { skill: 0, ply: 8, tracker: cdTracker, rng: () => 0.05 }).mistakeType, 'none', 'cooldown ply+4 blocked after bad');
assert.equal(chooseHumanMove(ruyFen, mockResult, { skill: 0, ply: 10, tracker: cdTracker, rng: () => 0.05 }).mistakeType, 'bad', 'cooldown expires after 2 turns');
// Undo back to ply 4 clears future block.
assert.equal(chooseHumanMove(ruyFen, mockResult, { skill: 0, ply: 4, tracker: cdTracker, rng: () => 0.05 }).mistakeType, 'bad', 'undo resets cooldown state');
console.log('PASS: cooldown spacing and undo recovery work deterministically.');

// 3. Maksimal preserves engine final choice even when forced rng tries to trigger an error; LiveCoach applies humanization too.
assert.equal(chooseHumanMove(ruyFen, mockResult, { skill: 20, ply: 4, rng: () => 0.0 }).uci, 'b5a4');
const coach = new LiveCoach(
  { search: async () => mockResult },
  () => {},
  { rng: () => 0.05 },
);
await coach.update(ruyFen, { skill: 0, style: 'objective', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6'] });
assert.equal(coach.state.mistakeType, 'bad');
assert.ok(coach.state.loss >= 115 && coach.state.loss <= 280);
await coach.update(ruyFen, { skill: 20, style: 'objective', moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6'] });
assert.equal(coach.state.mistakeType, 'none');
assert.equal(coach.state.move.from + coach.state.move.to, 'b5a4');
console.log('PASS: LiveCoach applies 4-level humanization at Santai-Menantang and preserves engine choice at Maksimal.');

// 3b. Adaptive mode mixes skills (0, 5, 12, 20) dynamically, and counterattack style prefers aggressive mistakes.
const adaptiveCounts = { 0: 0, 5: 0, 12: 0, 20: 0 };
const adaptiveRng = createRng(999);
const adaptiveTracker = new MistakeTracker();
for (let i = 0; i < 120; i++) {
  const s = resolveAdaptiveSkill(ruyFen, { ply: 6 + i * 2, tracker: adaptiveTracker, rng: adaptiveRng });
  adaptiveCounts[s]++;
}
assert.ok(adaptiveCounts[0] > 0 && adaptiveCounts[5] > 0 && adaptiveCounts[12] > 0 && adaptiveCounts[20] > 0,
  `Adaptive must sample across all 4 skills, got ${JSON.stringify(adaptiveCounts)}`);

const sharpFen = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 4 5';
const aggressivePick = chooseHumanMove(sharpFen, {
  bestmove: 'e1g1', cp: 40, mate: null, depth: 12,
  candidates: [
    { move: 'e1g1', cp: 40, mate: null, depth: 12 },
    { move: 'h2h3', cp: -40, mate: null, depth: 12 }, // passive miss (80 cp)
    { move: 'c4f7', cp: -45, mate: null, depth: 12 }, // aggressive check+capture miss (85 cp)
  ],
}, { skill: 0, ply: 8, rng: () => 0.45, preferAggressive: true });
assert.equal(aggressivePick.uci, 'c4f7', 'counterattack style must prefer active/aggressive inaccuracies when a miss occurs');
console.log(`PASS: Adaptive mode blends all levels (${JSON.stringify(adaptiveCounts)}) and keeps attacking-defense preference on human slips.`);

// 3c. Sabotage-top mode: bottom side gets strong counterattack suggestions, top side gets worst/blunder moves.
const worstPick = chooseWorstMove(ruyFen, mockResult);
assert.equal(worstPick.uci, 'd1e2');
assert.equal(worstPick.mistakeType, 'bad');
const sabotageCoach = new LiveCoach({
  search: async (_fen, opts) => ({
    bestmove: opts.multiPV >= 20 ? 'b5a4' : 'b5a4',
    cp: 40,
    mate: null,
    depth: 10,
    candidates: [
      { move: 'b5a4', cp: 40, mate: null, depth: 10 },
      { move: 'f3d4', cp: -480, mate: null, depth: 10 },
    ],
  }),
});
// Orientation = 'b' (user plays Black at the bottom, friend plays White at the top).
await sabotageCoach.update(ruyFen, { skill: 20, style: 'sabotage-top', orientation: 'b' });
assert.equal(sabotageCoach.state.move.from + sabotageCoach.state.move.to, 'f3d4', 'top side (White) receives worst move when orientation is Black');
const blackTurnFen = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 2 4';
const blackSabotageCoach = new LiveCoach({
  search: async () => ({
    bestmove: 'g8f6',
    cp: 35,
    mate: null,
    depth: 12,
    candidates: [
      { move: 'g8f6', cp: 35, mate: null, depth: 12 },
      { move: 'd8h4', cp: -520, mate: null, depth: 12 },
    ],
  }),
});
await blackSabotageCoach.update(blackTurnFen, { skill: 20, style: 'sabotage-top', orientation: 'b' });
assert.equal(blackSabotageCoach.state.move.from + blackSabotageCoach.state.move.to, 'g8f6', 'bottom side (Black) keeps strong suggestion');
console.log('PASS: sabotage-top recommends strong moves for the bottom color and blunders for the top color.');

// 4. Real Reckless WASM integration across Santai vs Maksimal on a real opening position.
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
  const game = new Chess();
  for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']) game.move(san);

  const casualSearch = await engine.search(game.fen(), { skill: 0, ...LEVEL_PROFILES[0] });
  assert.ok(casualSearch.candidates.length >= 10, `expected MultiPV candidates for Santai, got ${casualSearch.candidates.length}`);
  const casualBad = chooseHumanMove(game.fen(), casualSearch, { skill: 0, ply: 8, rng: () => 0.05 });
  const casualMiss = chooseHumanMove(game.fen(), casualSearch, { skill: 0, ply: 8, rng: () => 0.45 });
  assert.ok(['miss', 'bad'].includes(casualBad.mistakeType), 'real Reckless Santai search yields a bounded human mistake');
  assert.ok(casualBad.loss > 0 && casualBad.loss <= LEVEL_PROFILES[0].maxLossCp);
  assert.ok(['miss', 'bad'].includes(casualMiss.mistakeType));

  const maxSearch = await engine.search(game.fen(), { skill: 20, ...LEVEL_PROFILES[20] });
  const maxPick = chooseHumanMove(game.fen(), maxSearch, { skill: 20, ply: 8, rng: () => 0.0 });
  assert.equal(maxPick.mistakeType, 'none');
  assert.equal(maxPick.uci, maxSearch.bestmove);
  console.log(`PASS: real Reckless MultiPV (${casualSearch.candidates.length} candidates) produced Santai mistake ${casualBad.uci} (-${casualBad.loss} cp) while Maksimal kept bestmove ${maxPick.uci}.`);
} finally {
  child?.kill();
}
