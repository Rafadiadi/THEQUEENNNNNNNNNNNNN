import { Chess } from './vendor/chess.js';
import { moveAccuracy, winPercent } from './analysis.js';
import { detectPhase } from './nakamura.js';

// What earlier games teach the coach. Nothing is trained here: the app keeps
// the positions where a move cost a lot, and the phase of the game in which
// points were given away. The next game avoids those moves and is played more
// carefully in that phase. Everything stays on this device.
export const PHASES = ['opening', 'middlegame', 'endgame'];
const MAX_LESSONS = 2000, MAX_GAMES = 200;
// A move is a lesson when it costs at least this share of the winning chances.
const COSTLY = 9;
const positionKey = fen => fen.split(' ').slice(0, 4).join(' ');
const bounded = cp => Math.max(-10000, Math.min(10000, Number(cp) || 0));

// Turns of one colour with the evaluation before and after each move, from that
// colour's side. `evaluations` are White's scores of every position.
export function turnsFromReview(moves, evaluations, color) {
  const sign = color === 'w' ? 1 : -1;
  return moves.flatMap((move, ply) => (move.color !== color || !evaluations[ply + 1] ? [] : [{
    ply, fen: move.before, played: move.lan, best: evaluations[ply].bestmove || null,
    before: bounded(evaluations[ply].white * sign), after: bounded(evaluations[ply + 1].white * sign),
  }]));
}

export class Experience {
  constructor(storage = null, key = 'pion-experience') {
    this.storage = storage; this.key = key;
    this.clear(false);
    try {
      const saved = JSON.parse(storage?.getItem(key) || 'null');
      if (Array.isArray(saved?.lessons)) this.lessons = new Map(saved.lessons.filter(item => Array.isArray(item) && Array.isArray(item[1]?.avoid)));
      if (Array.isArray(saved?.games)) this.games = saved.games.filter(game => game && typeof game.id === 'string');
      for (const phase of PHASES) this.care[phase] = Math.max(0, Math.min(3, Number(saved?.care?.[phase]) || 0));
    } catch {}
  }
  clear(save = true) {
    this.lessons = new Map(); this.games = [];
    this.care = Object.fromEntries(PHASES.map(phase => [phase, 0]));
    if (save) this.save();
  }
  save() {
    try { this.storage?.setItem(this.key, JSON.stringify({ lessons: [...this.lessons], games: this.games, care: this.care })); } catch {}
  }

  // `result` is 1, 0.5 or 0 for the learning side, or null for an unfinished
  // game, which is then judged by its last evaluation.
  learn({ id, turns, result = null, ...details }) {
    if (!id || !turns?.length || this.games.some(game => game.id === id)) return null;
    const cost = Object.fromEntries(PHASES.map(phase => [phase, 0])), marks = Object.fromEntries(PHASES.map(phase => [phase, []]));
    let lessons = 0, worst = null;
    for (const { ply, fen, played, best, before, after } of turns) {
      const phase = detectPhase(new Chess(fen), ply), loss = Math.max(0, winPercent(before) - winPercent(after));
      marks[phase].push(moveAccuracy(before, after, 'w').accuracy);
      cost[phase] += loss;
      if (loss < COSTLY || !best || best === played) continue;
      const key = positionKey(fen), lesson = this.lessons.get(key) || { avoid: [], best };
      if (!lesson.avoid.includes(played)) lesson.avoid.push(played);
      lesson.best = best;
      lesson.avoid = lesson.avoid.filter(move => move !== best);
      this.lessons.delete(key); this.lessons.set(key, lesson); lessons++;
      if (!worst || loss > worst.loss) worst = { ply, phase, played, best, loss: Math.round(loss) };
    }
    while (this.lessons.size > MAX_LESSONS) this.lessons.delete(this.lessons.keys().next().value);
    const last = turns.at(-1).after, points = result ?? (last >= 150 ? 1 : last <= -150 ? 0 : 0.5);
    // Points lost: the most expensive phase gets more care. Otherwise all relax.
    const blamed = points < 1 ? PHASES.reduce((a, b) => (cost[b] > cost[a] ? b : a)) : null;
    for (const phase of PHASES) {
      if (phase === blamed && cost[phase] >= COSTLY) this.care[phase] = Math.min(3, this.care[phase] + (points === 0 ? 1 : 0.5));
      else if (marks[phase].length) this.care[phase] = Math.max(0, this.care[phase] - 0.25);
    }
    const mean = list => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length * 10) / 10 : null);
    const entry = { id, ...details, result: points, finished: result != null, lessons, worst,
      accuracy: mean(Object.values(marks).flat()), phases: Object.fromEntries(PHASES.map(phase => [phase, mean(marks[phase])])) };
    this.games.push(entry);
    while (this.games.length > MAX_GAMES) this.games.shift();
    this.save();
    return entry;
  }

  // Candidates without the moves that failed here before.
  recall(fen, result) {
    const lesson = this.lessons.get(positionKey(fen));
    if (!lesson || !result.candidates?.length || result.mate != null) return result;
    const candidates = result.candidates.filter(candidate => !lesson.avoid.includes(candidate.move));
    if (!candidates.length || candidates.length === result.candidates.length) return result;
    if (candidates.some(candidate => candidate.move === result.bestmove)) return { ...result, candidates, learned: true };
    // Today's search likes the old mistake again: keep it only when it is clearly best.
    const next = candidates.reduce((a, b) => (b.cp > a.cp ? b : a));
    if (result.cp - next.cp > 60) return result;
    return { ...result, bestmove: next.move, cp: next.cp, mate: next.mate, depth: next.depth, pv: next.pv, candidates, learned: true };
  }

  // Extra care, up to one step, for the colour that has been doing clearly worse.
  handicap(color) {
    const mean = side => { const list = this.games.filter(game => game.color === side && Number.isFinite(game.accuracy)).slice(-15).map(game => game.accuracy); return list.length < 4 ? null : list.reduce((a, b) => a + b, 0) / list.length; };
    const own = mean(color), other = mean(color === 'w' ? 'b' : 'w');
    return own == null || other == null || other - own < 3 ? 0 : Math.min(1, (other - own) / 6);
  }

  // How the accuracy is spread over a game. A careful phase gets a higher target
  // and smaller slips; the other phases pay for it, so the average stays.
  focus(phase, color = null) {
    const care = Math.min(3, (this.care[phase] || 0) + (color ? this.handicap(color) : 0)), others = PHASES.filter(name => name !== phase).reduce((sum, name) => sum + this.care[name], 0);
    return { care, shift: Math.max(-4, Math.min(10, care * 4 - others)), weakest: 36 + 15 * care, floor: 37 + 4 * care };
  }

  summary() {
    const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
    const recent = this.games.slice(-20);
    return {
      games: this.games.length, lessons: this.lessons.size,
      points: this.games.reduce((sum, game) => sum + game.result, 0),
      accuracy: mean(recent.map(game => game.accuracy).filter(Number.isFinite)),
      phases: Object.fromEntries(PHASES.map(phase => [phase, { accuracy: mean(recent.map(game => game.phases?.[phase]).filter(Number.isFinite)), care: this.care[phase] }])),
    };
  }
}
