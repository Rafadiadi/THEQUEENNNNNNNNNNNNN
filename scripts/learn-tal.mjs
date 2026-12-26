// Builds dist/data/tal-games.js and dist/tal-taste.js from https://www.pgnmentor.com/players/Tal.zip :
// every move Tal played, from the first to the last, and how much each kind of
// move attracted him compared with the other good moves of the position.
//   node scripts/learn-tal.mjs sample Tal.pgn part parts out.json   (about a minute, run the parts in parallel)
//   node scripts/learn-tal.mjs build Tal.pgn part0.json part1.json ...
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Chess } from '../dist/vendor/chess.js';
import { Engine } from '../dist/engine.js';
import { chooseTal, talFeatures } from '../dist/tal.js';

const [mode, pgn, ...rest] = process.argv.slice(2);
const key = fen => fen.split(' ').slice(0, 4).join(' ');
function* games() {
  for (const text of readFileSync(pgn, 'latin1').split(/(?=\[Event )/)) {
    const color = /\[White "Tal, Mi/.test(text) ? 'w' : /\[Black "Tal, Mi/.test(text) ? 'b' : null;
    if (!color) continue;
    const game = new Chess();
    try { game.loadPgn(text); } catch { continue; }
    yield { color, moves: game.history({ verbose: true }) };
  }
}

if (mode === 'sample') {
  const [part, parts, out] = [Number(rest[0]), Number(rest[1]), rest[2]];
  globalThis.Worker = class {
    constructor() {
      const child = this.child = spawn(process.execPath, [fileURLToPath(new URL('../tests/engine-cli.mjs', import.meta.url)), 'stockfish']);
      let buffer = '';
      child.stdout.on('data', data => { buffer += data; let end; while ((end = buffer.indexOf('\n')) >= 0) { const line = buffer.slice(0, end); buffer = buffer.slice(end + 1); this.onmessage?.({ data: line }); } });
    }
    postMessage(line) { this.child.stdin.write(line + '\n'); }
    terminate() { this.child.kill(); }
  };
  const engine = new Engine('stockfish'), samples = [], started = Date.now();
  await engine.init();
  let index = 0;
  // Two positions of a game at most, so no single game dominates.
  for (const { color, moves } of games()) {
    if (index++ % parts !== part) continue;
    if (Date.now() - started > 58000) break;
    const own = moves.map((move, ply) => ({ move, ply })).filter(({ move, ply }) => move.color === color && ply >= 12);
    for (let n = 0; n < 2 && own.length; n++) {
      const { move, ply } = own.splice(Math.floor(Math.random() * own.length), 1)[0];
      const result = await engine.search(move.before, { time: 110, depth: 14, multiPV: 14 });
      const best = Math.max(...result.candidates.map(candidate => candidate.cp));
      const near = result.candidates.filter(candidate => candidate.mate == null && best - candidate.cp <= 90);
      if (result.mate != null || near.length < 3 || !near.some(candidate => candidate.move === move.lan)) continue;
      samples.push({ game: index, fen: move.before, ply, chosen: move.lan, options: near.map(candidate => {
        const board = new Chess(move.before), played = board.move({ from: candidate.move.slice(0, 2), to: candidate.move.slice(2, 4), promotion: candidate.move[4] });
        const alone = chooseTal(move.before, { bestmove: candidate.move, cp: candidate.cp, mate: null, candidates: [candidate] }, { skill: 20, ply, learned: false });
        return { move: candidate.move, loss: best - candidate.cp, rules: alone.preference, features: talFeatures(board, played) };
      }) });
    }
  }
  writeFileSync(out, JSON.stringify(samples));
  console.log(part, samples.length);
  process.exit();
}

const samples = rest.flatMap(file => JSON.parse(readFileSync(file, 'utf8')));
const held = samples.filter(sample => sample.game % 5 === 0), train = samples.filter(sample => sample.game % 5);
const names = [...new Set(train.flatMap(sample => sample.options.flatMap(option => Object.keys(option.features))))].sort();
// The chance of each good move is a softmax of rules, evaluation loss and features.
function fit(set, useFeatures) {
  const weights = Object.fromEntries(['rules', 'loss', ...(useFeatures ? names : [])].map(name => [name, 0]));
  const read = (option, name) => (name === 'rules' ? option.rules / 5 : name === 'loss' ? option.loss / 50 : option.features[name] || 0);
  const value = option => Object.keys(weights).reduce((sum, name) => sum + weights[name] * read(option, name), 0);
  for (let round = 0; round < 500; round++) {
    const slope = Object.fromEntries(Object.keys(weights).map(name => [name, -0.002 * weights[name]]));
    for (const { options, chosen } of set) {
      const scores = options.map(option => Math.exp(value(option))), total = scores.reduce((a, b) => a + b, 0);
      options.forEach((option, i) => { const gap = (option.move === chosen ? 1 : 0) - scores[i] / total; for (const name in slope) { const x = read(option, name); if (x) slope[name] += gap * x / set.length; } });
    }
    for (const name in weights) weights[name] += 1.5 * slope[name];
  }
  return { weights, value };
}
const judge = (set, value) => {
  let hits = 0, logs = 0;
  for (const { options, chosen } of set) {
    const scores = options.map(option => Math.exp(value(option))), total = scores.reduce((a, b) => a + b, 0), at = options.findIndex(option => option.move === chosen);
    hits += scores[at] === Math.max(...scores); logs += Math.log(scores[at] / total);
  }
  return `${(hits / set.length * 100).toFixed(1)}% first choice, log-likelihood ${(logs / set.length).toFixed(3)}`;
};
const engineOnly = option => -option.loss / 20, rulesOnly = option => (option.rules - option.loss / 18) / 2;
const plain = fit(train, false), full = fit(train, true);
console.log(samples.length, 'positions; held out', held.length);
console.log('guess    ', (held.reduce((sum, sample) => sum + 1 / sample.options.length, 0) / held.length * 100).toFixed(1) + '%');
console.log('engine   ', judge(held, engineOnly));
console.log('old rules', judge(held, rulesOnly));
console.log('tuned    ', judge(held, plain.value));
console.log('learned  ', judge(held, full.value));
console.log(full.weights);
// The chooser the app ships, on games it did not learn from, without the archive.
let agree = 0;
for (const { fen, ply, chosen, options } of held) {
  const candidates = options.map(option => ({ move: option.move, cp: -option.loss, mate: null, depth: 14 }));
  agree += chooseTal(fen, { bestmove: candidates[0].move, cp: 0, mate: null, candidates }, { skill: 'sacrifice', ply, variety: { rng: () => 0, budget: 90, spread: 0.001, used: () => 0 } }).uci === chosen;
}
console.log('shipped  ', (agree / held.length * 100).toFixed(1) + '% first choice');
if (process.env.DRY) process.exit();

const book = {};
let count = 0;
for (const { color, moves } of games()) for (const move of moves) {
  if (move.color !== color) continue;
  const entry = book[key(move.before)] ??= {};
  entry[move.lan] = (entry[move.lan] || 0) + 1; count++;
}
const packed = Object.fromEntries(Object.entries(book).map(([fen, entry]) => [fen, Object.entries(entry).sort((a, b) => b[1] - a[1]).map(([move, n]) => (n > 1 ? `${move}:${n}` : move)).join(' ')]));
const taste = Object.fromEntries(names.map(name => [name, Number(full.weights[name].toFixed(3))]));
writeFileSync(new URL('../dist/data/tal-games.js', import.meta.url), `// Generated by scripts/learn-tal.mjs from the PGN Mentor archive of Mikhail Tal.\nexport default ${JSON.stringify(packed)};\n`);
writeFileSync(new URL('../dist/tal-taste.js', import.meta.url), `// Generated by scripts/learn-tal.mjs: how much each kind of move attracted Tal.\nexport const TASTE = ${JSON.stringify(taste, null, 1)};\n`);
console.log(count, 'moves,', Object.keys(packed).length, 'positions');
