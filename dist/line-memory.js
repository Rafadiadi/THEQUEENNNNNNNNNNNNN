// What the Sacrifice advice reads besides the engine: moves people rarely
// choose although they score well, and the lines used in earlier games.
import { Chess } from './vendor/chess.js';

const CORPUS_WAIT = 3000;
const positionKey = fen => fen.split(' ').slice(0, 4).join(' ');

let rareBook;
const loadRareBook = () => (rareBook ??= import('./data/rare-moves.js').then(module => module.default).catch(() => { rareBook = undefined; return {}; }));

// Real games together with the rare moves. Never delays a move for long.
export async function rareCorpus(corpus, fen) {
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

// Draws among the moves about as good as the best one, so games do not repeat
// themselves: three choices a move already make millions of lines. The style's own
// choice is a little likelier, moves played before in this line are rarer.
// Null: the choice stands.
export const FRESH_PLIES = 40;
export function freshMove(result, chosen, used, rng = Math.random, budget = 30) {
  if (result.mate != null) return null;
  const scored = (result.candidates || []).filter(candidate => candidate.mate == null && Number.isFinite(candidate.cp));
  const best = Math.max(...scored.map(candidate => candidate.cp));
  const pool = scored.filter(candidate => best - candidate.cp <= budget);
  if (pool.length < 2) return null;
  const weights = pool.map(candidate => (candidate.move === chosen ? 1.5 : 1) * Math.exp(-(best - candidate.cp) / 25) / (1 + 3 * used(candidate.move)));
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  const pick = pool.find((_, i) => (roll -= weights[i]) < 0) || pool.at(-1);
  return pick.move === chosen ? null : pick;
}

// How often each line was played, kept between games.
export class LineMemory {
  constructor(storage = null, key = 'pion-sacrifice-lines') {
    this.storage = storage;
    this.key = key;
    this.played = new Map();
    this.seeded = false;
    try {
      const saved = JSON.parse(storage?.getItem(key) || 'null');
      if (Array.isArray(saved?.played)) this.played = new Map(saved.played);
      this.seeded = Boolean(saved?.seeded);
    } catch {}
  }

  save() {
    try { this.storage?.setItem(this.key, JSON.stringify({ played: [...this.played], seeded: this.seeded })); } catch {}
  }

  // Takes the player's moves of games from before this memory existed, once.
  seed(games) {
    if (this.seeded) return;
    this.seeded = true;
    for (const { pgn, color } of games.slice(-60)) {
      const board = new Chess();
      try { board.loadPgn(pgn); } catch { continue; }
      const history = board.history({ verbose: true });
      // Lines are counted from the normal start only.
      if (!history.length || history[0].before !== new Chess().fen()) continue;
      const moves = history.slice(0, FRESH_PLIES).map(move => move.lan);
      for (let ply = color === 'b' ? 1 : 0; ply < moves.length; ply += 2) {
        const id = moves.slice(0, ply + 1).join(' ');
        this.played.set(id, (this.played.get(id) || 0) + 1);
      }
    }
    while (this.played.size > 2000) this.played.delete(this.played.keys().next().value);
    this.save();
  }

  remember(id) {
    const count = (this.played.get(id) || 0) + 1;
    this.played.delete(id);
    this.played.set(id, count);
    while (this.played.size > 2000) this.played.delete(this.played.keys().next().value);
    this.save();
  }
}
