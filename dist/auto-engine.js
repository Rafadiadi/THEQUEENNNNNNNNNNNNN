import { Chess } from './vendor/chess.js';
import { Engine } from './engine.js';
import { holdCouncil } from './council.js';

// The first one starts the game and also reviews it; the others join as soon as
// they are loaded. Phones and devices with little memory only get the light
// ones; all five together need about 1.4 GB.
export const LEAD = 'reckless';
export const crewFor = ({ deviceMemory = 8, userAgent = '' } = {}) => (deviceMemory < 8 || /Mobi|Android|iPhone|iPad/.test(userAgent) ? ['obsidian', 'lc0'] : ['obsidian', 'plentychess', 'stockfish', 'lc0']);

// Which engine advises this turn. The opponent's last move decides what the
// position asks for and their accuracy how strong the help should be; the engine
// that has just been used rarely comes twice in a row.
export function pickEngine(names, { fen, rival = { mean: null, count: 0 }, last = null, counts = {}, full = false, rng = Math.random }) {
  const board = new Chess(fen), legal = board.moves({ verbose: true });
  const sharp = board.isCheck() || legal.filter(move => move.captured).length >= 4 || legal.length >= 38;
  const strong = rival.count >= 3 && rival.mean >= 86, loose = rival.count >= 3 && rival.mean <= 76;
  // Leela's small network is too weak for the full-strength level.
  const able = names.filter(name => !full || name !== 'lc0');
  const weights = able.map(name => {
    let weight = 1 / (1 + 0.3 * (counts[name] || 0));
    if (name === last) weight *= 0.12;
    if (sharp) weight *= name === 'lc0' ? 0.4 : name === 'obsidian' ? 1 : 1.5;
    else if (name === 'lc0' || name === 'obsidian') weight *= 1.4;
    if (strong) weight *= { stockfish: 1.7, reckless: 1.7, lc0: 0.3 }[name] ?? 1;
    if (loose) weight *= { obsidian: 1.4, plentychess: 1.4, lc0: 1.4 }[name] ?? 1;
    return weight;
  });
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  return able.find((_, i) => (roll -= weights[i]) < 0) ?? able.at(-1);
}

// Leela proposes moves the others would not think of, but on a processor she
// misjudges tactics. In the crew her ideas are scored by the lead engine.
export function withIdeas(leela, lead) {
  const think = leela.search.bind(leela);
  leela.scale = lead.name;
  leela.think = think;
  leela.search = async (fen, options = {}) => {
    if (!(options.multiPV >= 5)) return lead.search(fen, options);
    const [ideas, scored] = await Promise.all([think(fen, options).catch(() => null), lead.search(fen, options)]);
    if (!ideas?.candidates.length) return scored;
    const kept = new Set([scored.bestmove, ...ideas.candidates.slice(0, 12).map(candidate => candidate.move)]);
    return { ...scored, candidates: scored.candidates.filter(candidate => kept.has(candidate.move)) };
  };
  return leela;
}

// The engine the app talks to: the chosen one, or with `auto` a whole crew.
export class PlayEngine extends Engine {
  constructor(name) { super(name); this.crew = null; this.turns = new Map(); this.plan = new Map(); this.onCrew = () => {}; }
  use(name) {
    for (const member of this.crew?.values() ?? []) member.worker?.terminate();
    this.crew = null; this.forget();
    super.use(name);
  }
  forget() { this.turns.clear(); this.plan.clear(); }
  get lead() { return this.crew?.get(LEAD); }
  async init(onProgress) {
    if (this.name !== 'auto') return super.init(onProgress);
    this.worker?.terminate(); this.worker = null;
    const crew = this.crew = new Map(), lead = new Engine(LEAD);
    crew.set(LEAD, lead);
    await lead.init(onProgress);
    if (this.crew !== crew) return lead.worker.terminate();
    this.ready = true;
    this.gather(crew, lead);
  }
  // One at a time, so the game stays smooth. A failed one is simply left out.
  async gather(crew, lead) {
    for (const name of crewFor(globalThis.navigator)) {
      const member = new Engine(name);
      try { await member.init(); } catch { member.worker?.terminate(); continue; }
      if (this.crew !== crew) return member.worker.terminate();
      // One engine guards every win, so the guard does not change its mind.
      member.guard = () => lead;
      if (name === 'lc0') withIdeas(member, lead);
      crew.set(name, member); this.onCrew(crew.size);
    }
  }
  guard() { return this.lead ?? super.guard(); }
  search(fen, options) { return this.crew ? this.lead.search(fen, options) : super.search(fen, options); }
  // Heaven: everyone who is ready thinks together.
  council(fen, context) { return holdCouncil(this.crew ? [...this.crew.values()] : [this], fen, { ...context, plan: this.plan }); }
  // The same position keeps its engine, so advice does not change on a redraw.
  turn({ fen, moves = [], rival, full = false, rng }) {
    if (!this.crew) return this;
    const line = ply => moves.slice(0, ply).join(' ');
    const known = this.crew.get(this.turns.get(line(moves.length)));
    if (known && !(full && known.name === 'lc0')) return known;
    const counts = {};
    for (let ply = moves.length - 2; ply >= 0; ply -= 2) { const name = this.turns.get(line(ply)); if (name) counts[name] = (counts[name] || 0) + 1; }
    const name = pickEngine([...this.crew.keys()], { fen, rival, full, rng, counts, last: moves.length > 1 ? this.turns.get(line(moves.length - 2)) : null });
    this.turns.set(line(moves.length), name);
    return this.crew.get(name);
  }
}
