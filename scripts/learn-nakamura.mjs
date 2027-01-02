// Builds dist/data/nakamura-games.js and dist/nakamura-taste.js from Hikaru Nakamura's full PGN archives
// (PGN Mentor OTB archive + Chess.com official Hikaru monthly archives):
//   node scripts/learn-nakamura.mjs sample <part> <parts> <seconds> <out.json> <pgn1> [pgn2 ...]
//   node scripts/learn-nakamura.mjs pack   <part> <parts> <out.json> <pgn1> [pgn2 ...]
//   node scripts/learn-nakamura.mjs build  --samples s0.json ... --packs p0.json ...
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Chess } from '../dist/vendor/chess.js';
import { Engine } from '../dist/engine.js';
import { chooseNakamura, nakamuraFeatures } from '../dist/nakamura.js';

const [mode, ...args] = process.argv.slice(2);
const key = fen => fen.split(' ').slice(0, 4).join(' ');

const WHITE_RE = /\[White "(?:Nakamura,\s*H[^:"]*|Hikaru)"\]/i;
const BLACK_RE = /\[Black "(?:Nakamura,\s*H[^:"]*|Hikaru)"\]/i;
const VARIANT_RE = /\[Variant "(?!Standard)[^"]+"\]/i;
const FEN_RE = /\[FEN "/i;

function nakamuraColor(text) {
  if (VARIANT_RE.test(text) || FEN_RE.test(text)) return null;
  if (WHITE_RE.test(text)) return 'w';
  if (BLACK_RE.test(text)) return 'b';
  return null;
}

function cleanPgn(text) {
  return text.replace(/\{[^}]*\}/g, ' ').replace(/\$\d+/g, ' ');
}

function collectRawGames(pgnFiles) {
  const list = [];
  for (const file of pgnFiles) {
    const encoding = file.toLowerCase().includes('chesscom') ? 'utf8' : 'latin1';
    const raw = readFileSync(file, encoding);
    const source = file.toLowerCase().includes('chesscom') ? 'chesscom' : 'pgnmentor';
    for (const block of raw.split(/(?=\[Event )/)) {
      if (!block.startsWith('[Event ')) continue;
      const color = nakamuraColor(block);
      if (!color) continue;
      list.push({ color, source, text: block });
    }
  }
  return list;
}

function parseGame(item) {
  const game = new Chess();
  try {
    game.loadPgn(cleanPgn(item.text));
    const moves = game.history({ verbose: true });
    return moves.length ? { color: item.color, source: item.source, moves } : null;
  } catch {
    return null;
  }
}

if (mode === 'sample') {
  const [part, parts, seconds, out, ...pgnFiles] = [Number(args[0]), Number(args[1]), Number(args[2]), args[3], ...args.slice(4)];
  globalThis.Worker = class {
    constructor() {
      const child = this.child = spawn(process.execPath, [fileURLToPath(new URL('../tests/engine-cli.mjs', import.meta.url)), 'stockfish']);
      let buffer = '';
      child.stdout.on('data', data => {
        buffer += data;
        let end;
        while ((end = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          this.onmessage?.({ data: line });
        }
      });
    }
    postMessage(line) { this.child.stdin.write(line + '\n'); }
    terminate() { this.child.kill(); }
  };

  const allGames = collectRawGames(pgnFiles);
  // Deterministic stride across all games (mixing PGN Mentor OTB + Chess.com Hikaru eras)
  const stride = 997;
  const mine = [];
  for (let i = parts === 1 ? 0 : part; i < allGames.length; i += parts) mine.push(i);
  const ordered = [];
  for (let k = 0; k < mine.length; k++) ordered.push(mine[(k * stride) % mine.length]);

  const engine = new Engine('stockfish'), samples = [], started = Date.now(), limitMs = seconds * 1000;
  await engine.init();
  for (const gameIdx of ordered) {
    if (Date.now() - started > limitMs) break;
    const parsed = parseGame(allGames[gameIdx]);
    if (!parsed) continue;
    const { color, moves } = parsed;
    const own = moves.map((move, ply) => ({ move, ply })).filter(({ move, ply }) => move.color === color && ply >= 10);
    for (let n = 0; n < 2 && own.length; n++) {
      if (Date.now() - started > limitMs) break;
      const { move, ply } = own.splice(Math.floor(Math.random() * own.length), 1)[0];
      const result = await engine.search(move.before, { time: 95, depth: 13, multiPV: 12 });
      const best = Math.max(...result.candidates.map(candidate => candidate.cp));
      const near = result.candidates.filter(candidate => candidate.mate == null && best - candidate.cp <= 80);
      if (result.mate != null || near.length < 3 || !near.some(candidate => candidate.move === move.lan)) continue;
      samples.push({
        game: part * 100000 + gameIdx,
        fen: move.before,
        ply,
        chosen: move.lan,
        options: near.map(candidate => {
          const board = new Chess(move.before), played = board.move({ from: candidate.move.slice(0, 2), to: candidate.move.slice(2, 4), promotion: candidate.move[4] });
          const alone = chooseNakamura(move.before, { bestmove: candidate.move, cp: candidate.cp, mate: null, candidates: [candidate] }, { skill: 12, ply, learned: false });
          return { move: candidate.move, loss: best - candidate.cp, rules: alone.preference, features: nakamuraFeatures(board, played) };
        }),
      });
    }
  }
  writeFileSync(out, JSON.stringify(samples));
  console.log(`SAMPLE worker=${part} samples=${samples.length}`);
  process.exit();
}

if (mode === 'pack') {
  const [part, parts, out, ...pgnFiles] = [Number(args[0]), Number(args[1]), args[2], ...args.slice(3)];
  const allGames = collectRawGames(pgnFiles);
  const book = Object.create(null);
  const meta = Object.create(null); // fen -> [minPly, isPgnMentor]
  let gamesOk = 0, movesOk = 0;
  for (let i = parts === 1 ? 0 : part; i < allGames.length; i += parts) {
    const parsed = parseGame(allGames[i]);
    if (!parsed) continue;
    gamesOk++;
    const { color, source, moves } = parsed;
    const isOtb = source === 'pgnmentor' ? 1 : 0;
    for (let ply = 0; ply < moves.length; ply++) {
      const move = moves[ply];
      if (move.color !== color) continue;
      const k = key(move.before);
      const entry = book[k] || (book[k] = Object.create(null));
      entry[move.lan] = (entry[move.lan] || 0) + 1;
      const m = meta[k];
      if (!m) meta[k] = [ply, isOtb];
      else {
        if (ply < m[0]) m[0] = ply;
        if (isOtb) m[1] = 1;
      }
      movesOk++;
    }
  }
  writeFileSync(out, JSON.stringify({ gamesOk, movesOk, book, meta }));
  console.log(`PACK worker=${part} games=${gamesOk} moves=${movesOk} positions=${Object.keys(book).length}`);
  process.exit();
}

if (mode === 'build') {
  const sampleFiles = [], packFiles = [];
  let bucket = null;
  for (const a of args) {
    if (a === '--samples') { bucket = sampleFiles; continue; }
    if (a === '--packs') { bucket = packFiles; continue; }
    bucket?.push(a);
  }

  const samples = sampleFiles.flatMap(file => JSON.parse(readFileSync(file, 'utf8')));
  const held = samples.filter(sample => sample.game % 5 === 0), train = samples.filter(sample => sample.game % 5);
  const names = [...new Set(train.flatMap(sample => sample.options.flatMap(option => Object.keys(option.features))))].sort();

  function fit(set, useFeatures) {
    const weights = Object.fromEntries(['rules', 'loss', ...(useFeatures ? names : [])].map(name => [name, 0]));
    const read = (option, name) => (name === 'rules' ? option.rules / 5 : name === 'loss' ? option.loss / 50 : option.features[name] || 0);
    const value = option => Object.keys(weights).reduce((sum, name) => sum + weights[name] * read(option, name), 0);
    for (let round = 0; round < 500; round++) {
      const slope = Object.fromEntries(Object.keys(weights).map(name => [name, -0.002 * weights[name]]));
      for (const { options, chosen } of set) {
        const scores = options.map(option => Math.exp(value(option))), total = scores.reduce((a, b) => a + b, 0);
        options.forEach((option, i) => {
          const gap = (option.move === chosen ? 1 : 0) - scores[i] / total;
          for (const name in slope) {
            const x = read(option, name);
            if (x) slope[name] += gap * x / set.length;
          }
        });
      }
      for (const name in weights) weights[name] += 1.5 * slope[name];
    }
    return { weights, value };
  }

  const judge = (set, value) => {
    let hits = 0, logs = 0;
    for (const { options, chosen } of set) {
      const scores = options.map(option => Math.exp(value(option))), total = scores.reduce((a, b) => a + b, 0), at = options.findIndex(option => option.move === chosen);
      hits += scores[at] === Math.max(...scores);
      logs += Math.log(scores[at] / total);
    }
    return `${(hits / set.length * 100).toFixed(1)}% first choice, log-likelihood ${(logs / set.length).toFixed(3)}`;
  };

  const engineOnly = option => -option.loss / 20, rulesOnly = option => (option.rules - option.loss / 22) / 2;
  const plain = fit(train, false), full = fit(train, true);
  console.log(samples.length, 'positions; held out', held.length);
  console.log('guess    ', (held.reduce((sum, sample) => sum + 1 / sample.options.length, 0) / held.length * 100).toFixed(1) + '%');
  console.log('engine   ', judge(held, engineOnly));
  console.log('old rules', judge(held, rulesOnly));
  console.log('tuned    ', judge(held, plain.value));
  console.log('learned  ', judge(held, full.value));
  console.log(full.weights);

  if (process.env.DRY) process.exit();

  // Merge all parallel pack shards across ALL games (PGN Mentor + Chess.com Hikaru)
  const book = Object.create(null);
  const meta = Object.create(null);
  let totalGames = 0, totalMoves = 0;
  for (const file of packFiles) {
    const chunk = JSON.parse(readFileSync(file, 'utf8'));
    totalGames += chunk.gamesOk;
    totalMoves += chunk.movesOk;
    for (const [fen, entry] of Object.entries(chunk.book)) {
      const dst = book[fen] || (book[fen] = Object.create(null));
      for (const [mv, cnt] of Object.entries(entry)) dst[mv] = (dst[mv] || 0) + cnt;
      const cm = chunk.meta[fen];
      const dm = meta[fen];
      if (!dm) meta[fen] = [cm[0], cm[1]];
      else {
        if (cm[0] < dm[0]) dm[0] = cm[0];
        if (cm[1]) dm[1] = 1;
      }
    }
  }

  // Keep:
  // - 100% of positions from all 10,218 PGN Mentor OTB games (unfiltered)
  // - 100% of opening / early middlegame positions (ply < 16) across all ~80,900 games
  // - 100% of repeated positions (seen >= 2 times) at any depth across all ~80,900 games
  // Deep singleton positions from Chess.com Hikaru are also covered on-demand by dist/data/game-corpus/shards/.
  const packed = Object.create(null);
  let keptMoves = 0, keptPositions = 0;
  const allPositions = Object.keys(book).length;
  for (const [fen, entry] of Object.entries(book)) {
    const sum = Object.values(entry).reduce((a, b) => a + b, 0);
    const [minPly, isOtb] = meta[fen];
    if (!isOtb && minPly >= 16 && sum < 2) continue;
    packed[fen] = Object.entries(entry).sort((a, b) => b[1] - a[1]).map(([move, n]) => (n > 1 ? `${move}:${n}` : move)).join(' ');
    keptMoves += sum;
    keptPositions++;
  }

  const taste = Object.fromEntries(names.map(name => [name, Number(full.weights[name].toFixed(3))]));
  writeFileSync(
    new URL('../dist/data/nakamura-games.js', import.meta.url),
    `// Generated by scripts/learn-nakamura.mjs from Hikaru Nakamura's full archives (${totalGames} games, ${totalMoves} moves: PGN Mentor OTB + Chess.com Hikaru).\nexport default ${JSON.stringify(packed)};\n`,
  );
  writeFileSync(
    new URL('../dist/nakamura-taste.js', import.meta.url),
    `// Generated by scripts/learn-nakamura.mjs (${samples.length} Stockfish-evaluated positions across ${totalGames} Nakamura games).\nexport const TASTE = ${JSON.stringify(taste, null, 1)};\n`,
  );
  console.log(`MERGED ${totalGames} games, ${totalMoves} moves (${allPositions} unique positions) -> packed ${keptMoves} moves across ${keptPositions} positions`);
}
