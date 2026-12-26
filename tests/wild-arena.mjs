// Plays real games: the "Tak terduga" bot against reduced-strength Reckless.
// Usage: node tests/wild-arena.mjs [games] [opponentSkill]
// Memory carries over from game to game, as it does in the browser.
import { spawn } from 'node:child_process';
import { Chess } from '../dist/vendor/chess.js';
import { Engine } from '../dist/engine.js';
import { readFile } from 'node:fs/promises';
import { GameCorpus } from '../dist/game-corpus.js';
import { WildBot, WildMemory, wildCorpus, wildSearch } from '../dist/wild-bot.js';
import { isBrilliant } from '../dist/sacrifice.js';
import { practicalCandidates } from '../dist/practical-play.js';

const games = Number(process.argv[2] || 6), opponentSkill = Number(process.argv[3] || 0);
let child;
globalThis.Worker = class {
  constructor() {
    child = spawn(process.execPath, ['tests/engine-cli.mjs']);
    let buffer = '';
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) { const data = buffer.slice(0, end); buffer = buffer.slice(end + 1); this.onmessage?.({ data }); }
    });
  }
  postMessage(command) { child.stdin.write(command + '\n'); }
  terminate() { child.kill(); }
};
const engine = new Engine();
await engine.init();
const corpus = new GameCorpus({ allowFile: true, fetcher: async url => new Response(await readFile(new URL(url.pathname, url))) });
const memory = new WildMemory(), progress = [];
const score = { win: 0, draw: 0, loss: 0, unfinished: 0 }, kinds = { none: 0, miss: 0, bad: 0, blunder: 0 }, gaps = {}, lines = new Set();
let rare = 0;
// Claimed brilliants are judged again by a deeper search than the bot used.
const sacrifices = { brilliant: 0, confirmed: 0, speculative: 0, gamesWithBrilliant: 0 };
for (let n = 0; n < games; n++) {
  const game = new Chess(), initialFen = game.fen(), bot = new WildBot({ memory }), side = n % 2 ? 'b' : 'w', moves = [];
  let since = null, shone = false;
  while (!game.isGameOver() && moves.length < 400) {
    const fen = game.fen();
    let uci;
    if (game.turn() === side) {
      const result = await engine.search(fen, { ...wildSearch(fen), time: 250, initialFen, moves });
      const pick = bot.choose(fen, result, practicalCandidates(fen, result, { initialFen, moves, maxConcession: 60, playForWin: true }), { moves, corpus: await wildCorpus(corpus, fen) });
      kinds[pick.mistakeType]++;
      if (pick.rare) rare++;
      if (pick.sacrifice && !pick.brilliant) sacrifices.speculative++;
      if (pick.brilliant) {
        sacrifices.brilliant++; shone = true;
        const deep = { skill: 20, time: 1500, depth: 18, multiPV: 1 };
        const before = await engine.search(fen, { ...deep, initialFen, moves });
        const after = new Chess(fen);
        after.move({ from: pick.uci.slice(0, 2), to: pick.uci.slice(2, 4), promotion: pick.uci[4] });
        const score = after.isCheckmate() ? 100000 : after.isDraw() ? 0 : -(await engine.search(after.fen(), { ...deep, initialFen, moves: [...moves, pick.uci] })).cp;
        if (score >= 99000 || isBrilliant(2, before.cp, score)) sacrifices.confirmed++;
      }
      if (pick.mistakeType === 'none') { if (since != null) since++; }
      else { if (since != null) gaps[since] = (gaps[since] || 0) + 1; since = 0; }
      uci = pick.uci;
    } else uci = (await engine.search(fen, { skill: opponentSkill, time: 60, depth: 5, initialFen, moves })).bestmove;
    game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    moves.push(uci);
  }
  const outcome = game.isCheckmate() ? (game.turn() === side ? 'loss' : 'win') : game.isDraw() ? 'draw' : 'unfinished';
  score[outcome]++;
  if (shone) sacrifices.gamesWithBrilliant++;
  if (outcome !== 'unfinished') bot.finish(outcome);
  progress.push(`${outcome[0]}${memory.learned.toFixed(2)}`);
  lines.add(side + moves.slice(0, 8).join(' '));
}
child.kill();
const total = Object.values(kinds).reduce((a, b) => a + b, 0);
console.log(JSON.stringify({ opponentSkill, games, score, errorPercent: Math.round(100 * (1 - kinds.none / total)), kinds, sacrifices, gaps, rarePerGame: +(rare / games).toFixed(1), distinctOpenings: lines.size, progress: progress.join(' ') }));
