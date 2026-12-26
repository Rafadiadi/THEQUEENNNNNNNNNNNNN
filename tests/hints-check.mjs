import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { LiveCoach } from '../dist/hints.js';
import { Engine } from '../dist/engine.js';
import { Chess } from '../dist/vendor/chess.js';

const board = new Chess();
board.move('e4'); board.move('e5');
const fen = board.fen();
const pending = [];
const fakeEngine = { search: (fen, options) => new Promise((resolve, reject) => pending.push({ fen, options, resolve, reject })) };
const coach = new LiveCoach(fakeEngine);
const first = coach.update(fen);
assert.equal(coach.state.status, 'loading');
assert.equal(pending[0].options.skill, 20);
coach.clear();
const second = coach.update(fen);
pending[0].resolve({ bestmove: 'g1f3', cp: 20, depth: 12 });
await first;
assert.equal(coach.state.status, 'loading', 'stale result from the same FEN after reset must be ignored');
pending[1].resolve({ bestmove: 'b1c3', cp: 30, depth: 14 });
await second;
assert.equal(coach.state.move.san, 'Nc3');
assert.equal(coach.state.white, 30);
await coach.update(fen);
assert.equal(pending.length, 2, 'ready advice for the same position should be reused');
console.log('PASS: advice uses full strength and ignores stale results, including same-FEN resets.');

board.move('Nf3');
const black = coach.update(board.fen());
pending[2].resolve({ bestmove: 'b8c6', cp: 25, depth: 13 });
await black;
assert.equal(coach.state.move.san, 'Nc6');
assert.equal(coach.state.white, -25);
console.log('PASS: black suggestions and evaluation are normalized correctly.');

coach.clear();
const failure = coach.update(fen);
pending[3].reject(new Error('Temporary engine error'));
await failure;
assert.equal(coach.state.status, 'error');
const retry = coach.update(fen);
pending[4].resolve({ bestmove: 'g1f3', cp: 5, depth: 10 });
await retry;
assert.equal(coach.state.status, 'ready');
console.log('PASS: failed suggestions can be retried.');

coach.clear();
const promotion = coach.update('7k/P7/8/8/8/8/8/7K w - - 0 1');
pending[5].resolve({ bestmove: 'a7a8q', cp: 500, depth: 10 });
await promotion;
assert.equal(coach.state.move.promotion, 'q');
assert.match(coach.state.move.san, /a8=Q/);
console.log('PASS: promotion advice includes the promoted piece.');

const casual = coach.update(fen, { skill: 0 });
assert.equal(pending[6].options.skill, 0);
assert.equal(pending[6].options.depth, 12);
const maximum = coach.update(fen, { skill: 20 });
assert.equal(pending[7].options.skill, 20);
assert.ok(pending[7].options.depth > pending[6].options.depth);
pending[6].resolve({ bestmove: 'b1c3', cp: 15, depth: 10 });
await casual;
assert.equal(coach.state.status, 'loading', 'a result from a previous strength selection must be ignored');
pending[7].resolve({ bestmove: 'g1f3', cp: 25, depth: 18 });
await maximum;
assert.equal(coach.state.skill, 20);
assert.equal(coach.state.move.san, 'Nf3');
console.log('PASS: recommendation level sets engine strength and search effort; changing level replaces old advice.');

const historyMoves = ['e2e4', 'e7e5'];
const withHistory = coach.update(fen, { initialFen: new Chess().fen(), moves: historyMoves });
assert.deepEqual(pending[8].options.moves, historyMoves);
pending[8].resolve({ bestmove: 'g1f3', cp: 25, depth: 18 });
await withHistory;
const changedHistory = coach.update(fen, { initialFen: new Chess().fen(), moves: ['g1f3','g8f6','f3g1','f6g8',...historyMoves] });
assert.equal(pending.length, 10, 'the same FEN with different repetition history requires a new search');
pending[9].resolve({ bestmove: 'g1f3', cp: 20, depth: 18 });
await changedHistory;
console.log('PASS: coach forwards move history and refreshes when repetition history changes at the same FEN.');

let processWorker;
const sentCommands = [];
globalThis.Worker = class {
  constructor() {
    processWorker = this.child = spawn(process.execPath, ['tests/engine-cli.mjs']);
    let buffer = '';
    this.child.stdout.on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const data = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        this.onmessage?.({ data });
      }
    });
    this.child.on('error', error => this.onerror?.(error));
  }
  postMessage(command) { sentCommands.push(command); this.child.stdin.write(command + '\n'); }
  terminate() { this.child.kill(); }
};
try {
  const engine = new Engine();
  await engine.init();
  const live = new LiveCoach(engine);
  const game = new Chess();
  game.move('e4');
  const reply = await engine.search(game.fen(), { skill: 0, time: 100, depth: 10 });
  game.move({ from: reply.bestmove.slice(0, 2), to: reply.bestmove.slice(2, 4), promotion: reply.bestmove[4] || 'q' });
  await live.update(game.fen());
  assert.equal(live.state.status, 'ready');
  assert.equal(live.state.move.color, 'w');
  assert.ok(game.moves().includes(live.state.move.san));
  assert.ok(live.state.depth > 0);
  const used = live.state.move;
  game.move({ from: used.from, to: used.to, promotion: used.promotion });
  live.clear();
  assert.equal(live.state.status, 'idle');
  console.log('PASS: real Reckless bot reply produces a legal player recommendation; it clears after the player moves.');
  const repeated = new Chess();
  const moves = ['g1f3','g8f6','f3g1','f6g8','g1f3','g8f6','f3g1'];
  for (const uci of moves) repeated.move({from:uci.slice(0,2),to:uci.slice(2,4)});
  const context = {initialFen:new Chess().fen(),moves};
  const result = await engine.search(repeated.fen(), {skill:20,time:150,depth:10,...context});
  assert.equal(sentCommands.filter(command=>command.startsWith('position ')).at(-1), `position fen ${context.initialFen} moves ${moves.join(' ')}`);
  assert.ok(repeated.move({from:result.bestmove.slice(0,2),to:result.bestmove.slice(2,4),promotion:result.bestmove[4]||'q'}));
  console.log('PASS: real Reckless receives the complete repetition history and returns a legal continuation.');
} finally {
  processWorker?.kill();
}
