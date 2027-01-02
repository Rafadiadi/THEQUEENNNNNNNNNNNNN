import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { Chess } from '../dist/vendor/chess.js';
import { Engine } from '../dist/engine.js';
import { LiveCoach } from '../dist/hints.js';
import { chooseNakamura, detectPhase, nakamuraHistory } from '../dist/nakamura.js';

// 1. Opening phase: Black favors dynamic KID / fianchetto setups over passive moves within budget.
const openingFen = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
assert.equal(detectPhase(new Chess(openingFen), 1), 'opening');
const openingPick = chooseNakamura(openingFen, {
  bestmove: 'd7d5',
  cp: 15,
  depth: 12,
  candidates: [
    { move: 'd7d5', cp: 15, mate: null, depth: 12 },
    { move: 'g8f6', cp: 14, mate: null, depth: 12 },
    { move: 'a7a6', cp: -40, mate: null, depth: 12 },
  ],
}, { skill: 12, ply: 1 });
assert.equal(openingPick.uci, 'g8f6');
assert.match(openingPick.reason, /setup fleksibel dari contoh repertoar Nakamura/);

// 2. Middlegame swindle: when trailing (cp <= -50), avoid queen trade and keep complications/checks.
const middlegameLikeFen = 'r2q1rk1/ppp2ppp/2n2n2/3pp3/3PP3/2N2N2/PPP2PPP/R1BQ1RK1 w - - 0 10';
assert.equal(detectPhase(new Chess(middlegameLikeFen), 18), 'middlegame');
const trailingMidFen = 'r2rk2r/ppp2ppp/2n5/3qp3/3Q4/2N5/PPP2PPP/R4RK1 w kq - 0 14';
const swindlePick = chooseNakamura(trailingMidFen, {
  bestmove: 'd4d5',
  cp: -180,
  depth: 14,
  candidates: [
    { move: 'd4d5', cp: -180, mate: null, depth: 14 }, // queen trade when behind
    { move: 'd4h4', cp: -195, mate: null, depth: 14 }, // keep queens & create pressure near e8
  ],
}, { skill: 12, ply: 26 });
assert.equal(swindlePick.uci, 'd4h4', 'when trailing, Nakamura avoids queen trades and keeps complications');
assert.match(swindlePick.reason, /swindle|ancaman balik/i);

// 3. Endgame phase: prioritize active 7th-rank rook and perpetual check tenacity when behind.
const endgameFen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 35';
assert.equal(detectPhase(new Chess(endgameFen), 68), 'endgame');
const rook7th = chooseNakamura(endgameFen, {
  bestmove: 'a1a3',
  cp: 30,
  depth: 14,
  candidates: [
    { move: 'a1a3', cp: 30, mate: null, depth: 14 },
    { move: 'a1a7', cp: 22, mate: null, depth: 14 },
  ],
}, { skill: 12, ply: 68 });
assert.equal(rook7th.uci, 'a1a7');
assert.match(rook7th.reason, /baris ketujuh|file terbuka/);

// 4. LiveCoach integration at Maksimal and Santai.
const coach = new LiveCoach({
  search: async (_fen, opts) => {
    assert.ok(opts.multiPV >= 5);
    return {
      bestmove: 'a1a3',
      cp: 30,
      depth: 14,
      candidates: [
        { move: 'a1a3', cp: 30, mate: null, depth: 14 },
        { move: 'a1a7', cp: 22, mate: null, depth: 14 },
      ],
    };
  },
});
await coach.update(endgameFen, { style: 'nakamura', skill: 20, moves: Array(68).fill('a1a2') });
assert.equal(coach.state.move.san, 'Ra3', 'Maksimal keeps the engine\'s final move over style');
assert.equal(coach.state.mistakeType, 'none');

// 4b. Real Nakamura archive (80k+ games) + Leela intuition (`leelaRank`) bonus.
const startHist = await nakamuraHistory(new Chess().fen());
assert.ok(startHist.length >= 3, 'Nakamura archive has real opening frequencies');
const afterD4Hist = await nakamuraHistory(openingFen);
assert.ok(afterD4Hist.some(([uci]) => uci === 'g8f6'), 'Nakamura archive includes 1...Nf6 against 1.d4');
const leelaGuided = chooseNakamura(middlegameLikeFen, {
  bestmove: 'c1e3',
  cp: 20,
  depth: 14,
  candidates: [
    { move: 'c1e3', cp: 20, mate: null, depth: 14 },
    { move: 'c1g5', cp: 15, mate: null, depth: 14, leelaRank: 0 },
  ],
}, { skill: 12, ply: 18 });
assert.equal(leelaGuided.uci, 'c1g5', 'Leela intuition lifts natural Nakamura moves inside budget');
assert.match(leelaGuided.reason, /intuisi posisional Leela/);
console.log('PASS: Nakamura style covers opening, full archive, Leela intuition, middlegame swindle, endgame activity, and LiveCoach integration.');

// 5. Real Reckless WASM check in Nakamura style.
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
  const actual = await engine.search(middlegameLikeFen, { skill: 20, time: 600, depth: 12, multiPV: 5 });
  const picked = chooseNakamura(middlegameLikeFen, actual, { skill: 20, ply: 18 });
  const legal = new Chess(middlegameLikeFen).move({ from: picked.uci.slice(0, 2), to: picked.uci.slice(2, 4), promotion: picked.uci[4] || 'q' });
  assert.ok(legal);
  assert.ok(picked.loss <= 28);
  console.log(`PASS: real Reckless Nakamura advice ${legal.san} (-${picked.loss} cp) is legal within elite budget.`);
} finally {
  child?.kill();
}
