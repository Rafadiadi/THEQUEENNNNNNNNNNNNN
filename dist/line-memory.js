// What the Sacrifice advice reads besides the engine: moves people rarely
// choose although they score well, and the lines used in earlier games.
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

// How often each line was played, kept between games.
export class LineMemory {
  constructor(storage = null, key = 'pion-sacrifice-lines') {
    this.storage = storage;
    this.key = key;
    this.played = new Map();
    try {
      const saved = JSON.parse(storage?.getItem(key) || 'null');
      if (Array.isArray(saved?.played)) this.played = new Map(saved.played);
    } catch {}
  }

  save() {
    try { this.storage?.setItem(this.key, JSON.stringify({ played: [...this.played] })); } catch {}
  }

  remember(id) {
    const count = (this.played.get(id) || 0) + 1;
    this.played.delete(id);
    this.played.set(id, count);
    while (this.played.size > 500) this.played.delete(this.played.keys().next().value);
    this.save();
  }
}
