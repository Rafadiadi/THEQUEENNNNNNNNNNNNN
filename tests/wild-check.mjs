import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { Chess } from '../dist/vendor/chess.js';
import { quality } from '../dist/analysis.js';
import { isBrilliant, sacrificeFinder } from '../dist/sacrifice.js';
import { LiveCoach } from '../dist/hints.js';
import { WildBot, WildMemory, wildCorpus, wildSearch } from '../dist/wild-bot.js';

function seeded(seed) {
  let state = seed >>> 0;
  return () => { state = (1664525 * state + 1013904223) >>> 0; return state / 4294967296; };
}
const fen = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4';
const losses = { b5a4: 0, b5c6: 10, e1g1: 15, c2c3: 65, h2h3: 95, a2a3: 135, g2g4: 220, d1e2: 350, f3g5: 520 };
const at = cp => ({
  bestmove: 'b5a4', cp, mate: null, depth: 12,
  candidates: Object.entries(losses).map(([move, loss]) => ({ move, cp: cp - loss, mate: null, depth: 12 })),
});
function run(cp, seed, turns = 600) {
  const bot = new WildBot({ rng: seeded(seed) });
  return Array.from({ length: turns }, () => bot.choose(fen, at(cp)));
}
const rate = picks => picks.filter(pick => pick.mistakeType !== 'none').length / picks.length;

const ahead = run(500, 1), behind = run(-400, 1);
assert.ok(rate(ahead) > 0.3, `must err often when ahead, got ${rate(ahead)}`);
assert.ok(rate(behind) < rate(ahead) / 2, 'must concentrate when losing');
assert.ok(ahead.some(pick => pick.mistakeType === 'blunder'), 'must include real blunders');
assert.ok(ahead.every(pick => pick.cp >= -430), 'an intentional mistake must not throw the game away outright');
assert.ok(behind.every(pick => pick.loss <= 150), 'no deep collapse when already losing');

const gaps = new Set();
let last = -1;
ahead.forEach((pick, i) => { if (pick.mistakeType !== 'none') { gaps.add(i - last); last = i; } });
assert.ok(gaps.size >= 6 && gaps.has(1), 'spacing between mistakes must vary, including back-to-back mistakes');
assert.notDeepEqual(run(40, 2, 30).map(pick => pick.uci), run(40, 3, 30).map(pick => pick.uci));
const mate = { ...at(40), cp: 100000, mate: 1 };
assert.equal(new WildBot({ rng: () => 0 }).choose(fen, mate).uci, 'b5a4', 'mate within two moves is played');

// Adaptation: a long game, a strong opponent and lost games all sharpen it.
const store = new Map();
const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
const pupil = new WildBot({ memory: new WildMemory(storage) });
pupil.finish('loss');
assert.equal(pupil.memory.learned, 0.1, 'a game it did not play teaches nothing');
for (let i = 0; i < 10; i++) { pupil.choose(fen, at(40)); pupil.finish('loss'); }
assert.equal(new WildMemory(storage).learned, 0.6, 'learning survives a reload and is capped');
pupil.choose(fen, at(40)); pupil.finish('win');
assert.ok(pupil.memory.learned < 0.6, 'a win relaxes it');
const rested = new WildBot(), facingStrong = new WildBot();
facingStrong.gifts = [0, 5, 10, 0, 5];
assert.ok(facingStrong.sharpness(20) > rested.sharpness(20) && rested.sharpness(100) > rested.sharpness(0));
const veteran = new WildBot({ rng: seeded(1), memory: new WildMemory(storage) });
const sharpened = Array.from({ length: 600 }, () => veteran.choose(fen, at(500)));
assert.ok(rate(sharpened) < rate(ahead) * 0.75, `must err less after learning: ${rate(sharpened)}`);
const tracked = new WildBot();
const { uci: own } = tracked.choose(fen, at(40));
tracked.choose(fen, at(400), undefined, { moves: [own, 'a7a6'] });
assert.equal(tracked.gifts.length, 1, 'the opponent is measured when the last move was really played');

// Sacrifices: real ones are found, trades and doomed pieces are not.
const greek = 'r1bq1rk1/pppnbppp/4p3/3pP3/3P4/2PB1N2/PP3PPP/RNBQK2R w KQ - 0 9';
assert.equal(sacrificeFinder(greek)('d3h7'), 2, 'bishop for a pawn');
assert.equal(sacrificeFinder(greek)('e1g1'), 0);
assert.equal(sacrificeFinder('4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1')('d1d5'), 0, 'a free queen is no sacrifice');
assert.equal(sacrificeFinder('3rk3/8/8/3r4/8/8/8/3RK3 w - - 0 1')('d1d5'), 0, 'an even trade is no sacrifice');
assert.equal(sacrificeFinder('6k1/8/8/8/3p4/2N5/8/6K1 w - - 0 1')('g1g2'), 0, 'a piece that already hung');
assert.ok(isBrilliant(3, 50, 30) && !isBrilliant(0, 50, 50) && !isBrilliant(3, 50, -100) && !isBrilliant(3, 900, 900));
const gift = loss => ({ bestmove: 'e1g1', cp: 60, mate: null, depth: 14, candidates: [['e1g1', 60], ['d3h7', 60 - loss], ['b1d2', 40]].map(([move, cp]) => ({ move, cp, mate: null, depth: 14 })) });
const offer = loss => Array.from({ length: 300 }, (_, i) => new WildBot({ rng: seeded(i * 104729) }).choose(greek, gift(loss))).filter(pick => pick.uci === 'd3h7');
assert.ok(offer(10).length > 200 && offer(10).every(pick => pick.brilliant && pick.mistakeType === 'none'), 'sound sacrifices are usually played');
const speculative = offer(90).filter(pick => pick.sacrifice).length;
assert.ok(speculative > 40 && speculative < 150, `speculative ones sometimes: ${speculative}`);
assert.ok(offer(90).every(pick => !pick.brilliant && pick.mistakeType === 'miss'), 'and never passed off as sound');
assert.ok(offer(300).every(pick => !pick.sacrifice), 'losing offers are not called sacrifices');
assert.equal(quality(0.5, true).label, 'Brilliant !!');

// Openings: variety between games. Endings: a slip never gives the win back.
const startFen = new Chess().fen();
const firstMoves = { e2e4: 35, d2d4: 33, g1f3: 30, c2c4: 28, g2g3: 20, b2b3: 5, f2f4: -10, b1c3: 10 };
const start = { bestmove: 'e2e4', cp: 35, mate: null, depth: 12, candidates: Object.entries(firstMoves).map(([move, cp]) => ({ move, cp, mate: null, depth: 12 })) };
const fresh = new WildBot({ rng: seeded(9) });
const openings = Array.from({ length: 16 }, () => { const { uci } = fresh.choose(startFen, start); fresh.reset(); return uci; });
assert.ok(new Set(openings).size >= 6, `openings must vary: ${openings}`);
const rookFen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 35';
const won = { bestmove: 'a1a7', cp: 600, mate: null, depth: 20, candidates: [['a1a7', 600], ['a1a3', 480], ['h2h3', 350], ['g1f1', 120], ['a1a2', -50]].map(([move, cp]) => ({ move, cp, mate: null, depth: 20 })) };
const closer = new WildBot({ rng: seeded(5) });
const finishes = Array.from({ length: 300 }, () => closer.choose(rookFen, won));
assert.ok(finishes.every(pick => pick.cp >= 300), 'a won ending must stay won');
assert.ok(new Set(finishes.map(pick => pick.uci)).size >= 2, 'the finish varies too');
assert.ok(wildSearch(rookFen).depth > wildSearch(startFen).depth);
assert.equal((await wildCorpus({ lookup: async () => ({ status: 'ready' }) }, rookFen)).status, 'ready', 'real games are consulted in endings too');
const startRare = (await wildCorpus({ lookup: async () => null }, startFen)).rare;
assert.ok(startRare.length >= 3 && !startRare.includes('e2e4'), `rare first moves: ${startRare}`);
const share = rare => {
  const picks = Array.from({ length: 400 }, (_, i) => new WildBot({ rng: seeded(i * 7919) }).choose(startFen, start, undefined, { corpus: { rare } }));
  return picks.filter(pick => pick.uci === 'f2f4').length;
};
assert.ok(share(['f2f4']) > 2 * share([]), 'rare but successful moves are preferred');

// Recommendations: same behaviour, and every deliberate mistake is labelled.
let options;
const coach = new LiveCoach({ search: async (_fen, opts) => { options = opts; return at(500); } }, () => {}, { rng: seeded(4) });
const labels = { none: 0, marked: 0 };
for (let i = 0; i < 80; i++) {
  coach.clear();
  await coach.update(fen, { skill: 'wild', style: 'nakamura', orientation: 'w', favorBottom: true });
  const { status, mistakeType, reason, message } = coach.state;
  assert.equal(status, 'ready', message);
  assert.equal(/sengaja|spekulatif/.test(reason), mistakeType !== 'none', reason);
  if (mistakeType !== 'none') assert.match(reason, /Langkah engine: Ba4/);
  labels[mistakeType === 'none' ? 'none' : 'marked']++;
}
assert.equal(options.skill, 20);
assert.equal(options.multiPV, 30);
assert.ok(labels.marked >= 15 && labels.none >= 15, JSON.stringify(labels));
await coach.update(new Chess().fen().replace(' w ', ' b '), { skill: 'wild', orientation: 'w', favorBottom: true });
assert.equal(options.multiPV, 40, 'the weakened top side keeps its own rule');

// The app itself: choosing the level must reach the bot search, even with
// "Utamakan warna di bawah" on, and must survive in storage.
const dom = new JSDOM(await readFile(new URL('../dist/index.html', import.meta.url), 'utf8'), { url: 'https://pion.test/' });
const searches = [];
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
globalThis.window = dom.window; globalThis.document = dom.window.document; globalThis.localStorage = dom.window.localStorage;
globalThis.Worker = class {
  postMessage(command) {
    const reply = data => setTimeout(() => this.onmessage?.({ data }), 0);
    if (command === 'uci') reply('uciok');
    if (command === 'isready') reply('readyok');
    if (command.startsWith('setoption name MultiPV')) this.multiPV = Number(command.split(' ').at(-1));
    if (command.startsWith('position')) this.position = command;
    if (command.startsWith('go')) {
      searches.push(this.multiPV);
      const [initial, played] = this.position.slice(13).split(' moves ');
      const board = new Chess(initial);
      for (const uci of played?.split(' ') || []) board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      const replies = board.moves({ verbose: true }).slice(0, 2).map(move => move.from + move.to + (move.promotion || ''));
      reply(replies.map((uci, i) => `info depth 12 multipv ${i + 1} score cp ${20 - i} pv ${uci}`).join('\n') + `\nbestmove ${replies[0]}`);
    }
  }
  terminate() {}
};
localStorage.setItem('pion-bot-level', 'wild');
localStorage.setItem('pion-hint-level', 'wild');
for (const id of ['botLevelSelect', 'botDifficulty', 'hintLevel', 'difficulty']) assert.ok(document.querySelector(`#${id} option[value="wild"]`), id);
await import('../dist/app.js');
const until = async test => { for (let i = 0; i < 200 && !test(); i++) await new Promise(done => setTimeout(done, 10)); assert.ok(test(), 'timed out'); };
await until(() => document.getElementById('botLevelSelect').value === 'wild');
document.getElementById('newMode').value = 'bot';
document.getElementById('botDifficulty').value = 'wild';
document.getElementById('difficulty').value = 'wild';
document.getElementById('color').value = 'b';
await new Promise(done => setTimeout(done, 100));
document.getElementById('newForm').dispatchEvent(new dom.window.SubmitEvent('submit', { submitter: document.getElementById('startBtn'), bubbles: true, cancelable: true }));
await until(() => searches.includes(30));
await until(() => document.getElementById('moveCount').textContent === '1 langkah');
assert.equal(localStorage.getItem('pion-bot-level'), 'wild');
assert.equal(document.getElementById('hintLevel').value, 'wild');
await until(() => /Tak terduga/.test(document.getElementById('hintStatus').textContent) && /^Tak terduga/.test(document.getElementById('hintReason').textContent));
// A finished game teaches the recommendations; the bot made no move here.
document.getElementById('importText').value = '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1';
document.getElementById('confirmImport').click();
await until(() => /^Tak terduga/.test(document.getElementById('hintReason').textContent) && !document.getElementById('hintResult').hidden);
document.querySelector('[data-square="f7"]').click();
document.querySelector('[data-square="g7"]').click();
assert.ok(Math.abs(new WildMemory(localStorage, 'pion-wild-coach').learned - 0.04) < 1e-9, 'a win is recorded for the recommended side');
assert.equal(new WildMemory(localStorage, 'pion-wild-bot').learned, 0.1);
console.log(`PASS: unpredictable bot errs ${Math.round(rate(ahead) * 100)}% ahead, ${Math.round(rate(behind) * 100)}% behind, with ${gaps.size} different gaps; the app plays it.`);
process.exit(0);
