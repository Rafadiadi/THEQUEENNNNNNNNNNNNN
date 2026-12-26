import { Chess } from './vendor/chess.js';
import { OPENING_BOOK } from './data/human-openings.js';
import { isBrilliant, sacrificeFinder } from './sacrifice.js';

// Level for the bot and the live coach. It is unpredictable from the first move
// to the last, errs often and irregularly, and adapts: it sharpens as the game
// goes on, when the opponent plays well, and after games it failed to win.
const OPENING_PLIES = 16;
const RARE_MARGIN = 110;
const GAMBIT_MARGIN = 110;
const BRILLIANT_CHANCE = 0.85;
const GAMBIT_CHANCE = 0.3;
const FOLLOW_UP = 3;
const LEARNED = [-0.5, 0.6];
const CORPUS_WAIT = 3000;
const positionKey = fen => fen.split(' ').slice(0, 4).join(' ');
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function isEnding(fen) {
  const officers = fen.split(' ')[0].match(/[nbrq]/gi) || [];
  return officers.length <= 6 || (!officers.some(piece => 'qQ'.includes(piece)) && officers.length <= 8);
}

// Endings need depth to be converted; earlier phases need many alternatives.
export function wildSearch(fen) {
  return isEnding(fen)
    ? { skill: 20, time: 1200, depth: 22, multiPV: 8 }
    : { skill: 20, time: 900, depth: 16, multiPV: 30 };
}

let rareBook;
const loadRareBook = () => (rareBook ??= import('./data/rare-moves.js').then(module => module.default).catch(() => { rareBook = undefined; return {}; }));

// Real games by people, for human-looking variety, and the moves people rarely
// choose although they score well. Never delays a move for long.
export async function wildCorpus(corpus, fen) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(null), CORPUS_WAIT); });
  try {
    const [games, rare] = await Promise.all([
      Promise.race([corpus.lookup(fen), late]),
      Promise.race([loadRareBook(), late]),
    ]);
    return { ...games, rare: (rare?.[positionKey(fen)] || '').split(' ').filter(Boolean) };
  } finally { clearTimeout(timer); }
}

// What survives between games: learned sharpness and the openings already used.
export class WildMemory {
  constructor(storage = null, key = 'pion-wild-memory') {
    this.storage = storage;
    this.key = key;
    this.learned = 0.1;
    this.played = new Map();
    try {
      const saved = JSON.parse(storage?.getItem(key) || 'null');
      if (Number.isFinite(saved?.learned)) this.learned = clamp(saved.learned, ...LEARNED);
      if (Array.isArray(saved?.played)) this.played = new Map(saved.played);
    } catch {}
  }

  save() {
    try { this.storage?.setItem(this.key, JSON.stringify({ learned: this.learned, played: [...this.played] })); } catch {}
  }

  remember(id) {
    const count = (this.played.get(id) || 0) + 1;
    this.played.delete(id);
    this.played.set(id, count);
    while (this.played.size > 500) this.played.delete(this.played.keys().next().value);
    this.save();
  }

  // Wins relax it, even below its starting level, so it stays beatable.
  learn(outcome) {
    this.learned = clamp(this.learned + { loss: 0.12, draw: 0.08, win: -0.06 }[outcome], ...LEARNED);
    this.save();
  }
}

// error: chance of an intentional mistake per move; spread: how many centipawns
// count as "about as good" when choosing an ordinary move.
export const MOODS = {
  reckless: { error: 0.55, spread: 60, taste: move => (move.captured ? 1 : 0) + (/[+#]/.test(move.san) ? 1.5 : 0) },
  sloppy: { error: 0.62, spread: 55, taste: () => 0 },
  quirky: { error: 0.42, spread: 75, taste: move => ('ah'.includes(move.to[0]) ? 1 : 0) + (move.piece === 'k' || move.piece === 'q' ? 0.6 : 0) },
  quiet: { error: 0.36, spread: 45, taste: move => (move.captured || /[+#]/.test(move.san) ? -1 : 0.4) },
  focused: { error: 0.1, spread: 20, taste: () => 0 },
};

// [chance weight, minimum loss, maximum loss] in centipawns.
const ERROR_SIZES = [[0.25, 60, 130], [0.35, 130, 280], [0.4, 280, 650]];
const LOSING = -180;
const uciPattern = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

function weightedPick(items, weight, rng) {
  const weights = items.map(weight);
  let roll = rng() * weights.reduce((sum, value) => sum + value, 0);
  for (let i = 0; i < items.length; i++) {
    roll -= weights[i];
    if (roll < 0) return items[i];
  }
  return items.at(-1);
}

function readCandidates(fen, result) {
  const board = new Chess(fen);
  const list = [];
  for (const candidate of result.candidates || []) {
    if (!uciPattern.test(candidate.move || '') || !Number.isFinite(candidate.cp)) continue;
    try {
      const played = board.move({ from: candidate.move.slice(0, 2), to: candidate.move.slice(2, 4), promotion: candidate.move[4] });
      const draw = board.isDraw();
      board.undo();
      list.push({ ...candidate, played, draw });
    } catch {}
  }
  return list;
}

export class WildBot {
  constructor({ rng = Math.random, memory = new WildMemory() } = {}) {
    this.rng = rng;
    this.memory = memory;
    this.reset();
  }

  reset() {
    this.mood = null;
    this.movesLeft = 0;
    this.last = null;
    this.followUp = 0;
    this.gifts = [];
  }

  // Call once when a game ends; ignored if this bot did not take part.
  finish(outcome) {
    if (this.last) this.memory.learn(outcome);
    this.reset();
  }

  nextMood(cp) {
    if (this.movesLeft-- > 0) return this.mood;
    const concentrate = cp < LOSING ? 4 : 1;
    this.mood = weightedPick(Object.keys(MOODS), name => (name === 'focused' ? concentrate : 1), this.rng);
    this.movesLeft = Math.floor(this.rng() * 6);
    return this.mood;
  }

  // 0 = the mood's own error rate, 1 = almost no deliberate mistakes; below
  // zero it errs even more.
  sharpness(ply) {
    let value = this.memory.learned + Math.min(0.3, ply / 250);
    if (this.gifts.length >= 4) {
      const average = this.gifts.reduce((sum, gift) => sum + gift, 0) / this.gifts.length;
      value += average < 25 ? 0.3 : average < 50 ? 0.15 : average > 100 ? -0.15 : 0;
    }
    return clamp(value, -0.5, 1);
  }

  // `steady` is the same search with repetitions and wasted wins filtered out.
  // Ordinary moves use it; intentional mistakes use the unfiltered result.
  choose(fen, result, steady = result, { moves = [], corpus = null } = {}) {
    const ply = moves.length;
    // How much the opponent gave away since our last move, if it was played.
    if (this.last && moves.at(-2) === this.last.uci && ply === this.last.ply + 2) {
      this.gifts.push(clamp(clamp(result.cp, -1000, 1000) - clamp(this.last.cp, -1000, 1000), 0, 400));
      if (this.gifts.length > 8) this.gifts.shift();
    }
    const pick = this.select(fen, result, steady, ply, corpus);
    this.last = { uci: pick.uci, cp: pick.cp, ply };
    if (ply < OPENING_PLIES) this.memory.remember(`${positionKey(fen)} ${pick.uci}`);
    return pick;
  }

  // Sound sacrifices are taken most of the time; speculative ones sometimes.
  sacrifice(fen, steady, candidates) {
    const { rng } = this;
    const given = sacrificeFinder(fen);
    if (steady.mate > 0) {
      const mates = candidates.filter(candidate => candidate.mate > 0 && candidate.mate <= steady.mate && given(candidate.move) >= 2);
      return mates.length ? { candidate: weightedPick(mates, () => 1, rng), brilliant: true } : null;
    }
    if (steady.cp >= 700) return null;
    const offers = candidates.filter(candidate => candidate.mate == null && !candidate.draw &&
      steady.cp - candidate.cp <= GAMBIT_MARGIN && candidate.cp >= -50 && given(candidate.move) >= 2);
    const brilliant = offers.filter(candidate => isBrilliant(2, steady.cp, candidate.cp));
    if (brilliant.length && rng() < BRILLIANT_CHANCE) return { candidate: weightedPick(brilliant, () => 1, rng), brilliant: true };
    const gambits = offers.filter(candidate => !brilliant.includes(candidate));
    return gambits.length && rng() < GAMBIT_CHANCE ? { candidate: weightedPick(gambits, () => 1, rng), brilliant: false } : null;
  }

  select(fen, result, steady, ply, corpus) {
    const { rng } = this;
    const mood = this.nextMood(result.cp);
    const sharpness = this.sharpness(ply);
    const { error, spread, taste } = MOODS[mood];
    const baseline = { uci: steady.bestmove, cp: steady.cp, mate: steady.mate, depth: steady.depth, loss: 0, mistakeType: 'none', mood };
    if (result.mate < 0) return baseline;

    const best = Math.min(result.cp, 1500);
    const finish = (candidate, mistakeType) => ({
      uci: candidate.move, cp: candidate.cp, mate: candidate.mate, depth: candidate.depth,
      loss: Math.max(0, best - candidate.cp), mistakeType, mood,
    });
    const ending = isEnding(fen);
    const converting = best >= 200 && (ending || ply >= 80);

    const candidates = readCandidates(fen, steady);
    const offer = this.sacrifice(fen, steady, candidates);
    if (offer) {
      this.followUp = FOLLOW_UP;
      const { candidate, brilliant } = offer;
      const picked = finish(candidate, 'none');
      return { ...picked, mistakeType: picked.loss >= 60 && !brilliant ? 'miss' : 'none', sacrifice: true, brilliant };
    }
    // After giving up material the attack has to be played properly.
    const committed = this.followUp-- > 0;

    // A losing bot errs less often, and so does one that is finishing a won
    // game. The lowest acceptable position is random too, except when
    // converting: then a slip may cost time but not the win.
    const chance = error * (1 - 0.85 * sharpness) * (best < LOSING ? 0.2 : converting ? 0.35 : 1);
    if (!committed && !(result.mate > 0 && result.mate <= 2) && rng() < chance) {
      const floor = best < LOSING ? best - 150 : converting ? Math.max(180, best * 0.5) : -(130 + rng() * 300) * (1 - 0.5 * sharpness);
      const slips = readCandidates(fen, result).filter(candidate =>
        candidate.mate == null && !candidate.draw && candidate.cp >= floor && best - candidate.cp >= 60);
      const size = weightedPick(ERROR_SIZES, ([weight]) => weight, rng);
      const sized = slips.filter(candidate => best - candidate.cp >= size[1] && best - candidate.cp < size[2]);
      const pool = sized.length ? sized : slips.filter(candidate => best - candidate.cp < 650);
      if (pool.length) {
        const slip = weightedPick(pool, candidate => Math.exp(taste(candidate.played) * 0.7), rng);
        return finish(slip, best - slip.cp >= 280 ? 'blunder' : best - slip.cp >= 130 ? 'bad' : 'miss');
      }
    }

    if (steady.mate > 0) {
      // Any equally fast mate will do, so even the finish varies.
      const mates = candidates.filter(candidate => candidate.mate > 0 && candidate.mate <= steady.mate);
      return mates.length ? finish(weightedPick(mates, () => 1, rng), 'none') : baseline;
    }
    const opening = ply < OPENING_PLIES;
    const width = committed ? 15 : opening ? Math.max(60, spread) : converting ? spread * 0.6 : spread;
    // Odd moves that work in practice may cost a little more, but never when
    // that would leave this side clearly worse.
    const rare = new Set(corpus?.rare);
    const sound = candidates.filter(candidate => candidate.mate == null && (steady.cp - candidate.cp <= width ||
      (rare.has(candidate.move) && !converting && steady.cp - candidate.cp <= RARE_MARGIN && candidate.cp >= -120)));
    if (!sound.length) return baseline;

    const key = positionKey(fen);
    const book = opening ? new Set((OPENING_BOOK[key] || []).map(([move]) => move)) : null;
    const seen = corpus?.status === 'ready' ? new Map(corpus.entries.map(([move, ...counts]) => [move, counts.reduce((a, b) => a + b, 0)])) : new Map();
    const games = [...seen.values()].reduce((a, b) => a + b, 0);
    const chosen = weightedPick(sound, candidate => {
      const { move, played } = candidate;
      let weight = Math.exp(taste(played) * 0.7 - Math.max(0, steady.cp - candidate.cp) / (width / 1.2));
      // Prefer known but uncommon choices, avoid what most people would play,
      // and above all avoid what this bot has already used here.
      if (rare.has(move)) weight *= 40;
      if (book?.has(move)) weight *= 4;
      if (games >= 5) weight *= (seen.get(move) || 0) / games > 0.25 ? 0.35 : 2;
      if (opening) weight /= 1 + 3 * (this.memory.played.get(`${key} ${move}`) || 0);
      // Captures and pawn moves keep a won game moving towards its end.
      if (converting && (played.captured || played.piece === 'p')) weight *= 2;
      return weight;
    }, rng);
    // An ordinary pick can turn out to be a sound sacrifice as well.
    const brilliant = isBrilliant(2, steady.cp, chosen.cp) && sacrificeFinder(fen)(chosen.move) >= 2;
    if (brilliant) this.followUp = FOLLOW_UP;
    return { ...finish(chosen, 'none'), rare: rare.has(chosen.move), sacrifice: brilliant, brilliant };
  }
}
