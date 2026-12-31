import { Chess } from './vendor/chess.js';
import { moveAccuracy, winPercent } from './analysis.js';

// Recommendations at the Sacrifice level aim for this average accuracy. The
// review measures it again with another search, so single games still vary.
// Engines space their scores differently, so the same slip looks smaller in one
// than in another; the others were tuned to end up near Reckless.
export const PACE = { target: 75, obsidian: 64, plentychess: 77, lc0: 58 };

const score = candidate => (candidate.mate > 0 ? 10000 : candidate.mate < 0 ? -10000 : candidate.cp);
const accuracyOf = (best, after) => moveAccuracy(best, after, 'w').accuracy;

// Accuracy of the moves really played so far, judged by the searches made for
// the advice. Entries belong to one move sequence, so undo and new games need
// no special care.
export class AccuracyPace {
  constructor() { this.seen = new Map(); }
  // `base` is the pace of the engine that judged (see PACE), so entries of
  // different engines can be averaged.
  record(moves, result, base = PACE.target) {
    const candidates = result.candidates || [];
    if (!candidates.length) return;
    const scores = new Map(candidates.map(candidate => [candidate.move, score(candidate)]));
    this.seen.set(moves.length, { base, bestmove: result.bestmove, line: moves.join(' '), scores, best: Math.max(...scores.values()), worst: Math.min(...scores.values()) });
  }
  // The turns of one colour in this game, for Experience.
  turns(moves, fens, color) {
    const turns = [];
    for (let ply = 0; ply < moves.length; ply++) {
      const entry = this.seen.get(ply);
      if (fens[ply]?.split(' ')[1] !== color || !entry || entry.line !== moves.slice(0, ply).join(' ')) continue;
      turns.push({ ply, fen: fens[ply], played: moves[ply], best: entry.bestmove, before: entry.best, after: entry.scores.get(moves[ply]) ?? entry.worst });
    }
    return turns;
  }
  average(moves, base = PACE.target) {
    let sum = 0, count = 0;
    for (let ply = moves.length % 2; ply < moves.length; ply += 2) {
      const entry = this.seen.get(ply);
      if (!entry || entry.line !== moves.slice(0, ply).join(' ')) continue;
      sum += accuracyOf(entry.best, entry.scores.get(moves[ply]) ?? entry.worst) - entry.base + base; count++;
    }
    return { mean: count ? sum / count : null, count };
  }
}

// How accurately the other side has been playing, from the same searches. In a
// game against the bot only our own turns are searched; then a reply is judged
// by how much the evaluation moved between two of our turns.
export function rivalAccuracy(pace, moves) {
  let sum = 0, weight = 0, count = 0;
  const entryAt = ply => {
    const entry = pace.seen.get(ply);
    return entry && entry.line === moves.slice(0, ply).join(' ') ? entry : null;
  };
  for (let ply = 1 - moves.length % 2; ply < moves.length; ply += 2) {
    const own = entryAt(ply), before = ply ? entryAt(ply - 1) : null, after = entryAt(ply + 1);
    let accuracy;
    if (own) accuracy = accuracyOf(own.best, own.scores.get(moves[ply]) ?? own.worst);
    else if (before && after) accuracy = accuracyOf(-(before.scores.get(moves[ply - 1]) ?? before.worst), -after.best);
    else continue;
    // Recent moves count more, so the level follows a player who warms up or tires.
    const share = 0.93 ** ((moves.length - 1 - ply) / 2);
    sum += share * accuracy; weight += share; count++;
  }
  return { mean: count ? sum / weight : null, count };
}

// How loosely the other side plays: 0 against accurate play, 1 against very weak play.
export const looseness = rival => rival.mean == null ? 0 : Math.min(1, rival.count / 6) * Math.max(0, Math.min(1, (90 - rival.mean) / 14));

// The Adaptive target: the normal pace, raised a little against accurate play or
// while there is no lead after the opening, lowered clearly against loose play.
// The two reasons do not add up.
export function adaptiveTarget(base, rival, { cp = 0, ply = 0 } = {}) {
  const trust = Math.min(1, rival.count / 6);
  const mirror = rival.mean == null ? 0 : trust * Math.max(-12, Math.min(2, (rival.mean - 82) * 0.8));
  return base - 1 + (ply >= 16 && cp < 120 ? Math.max(mirror, 1.5) : mirror);
}

// The lowest winning chance an Adaptive slip may leave. It sinks during the game:
// little may be lost in the opening, more when the endgame is near.
export const adaptiveFloor = ply => Math.max(24, 44 - ply * 0.3);

// The wide search behind the advice is shallow, so one deeper line decides how
// good the position really is.
export async function lookDeeper(engine, fen, { initialFen, moves = [] } = {}) {
  if (moves.length < 4) return null;
  engine = await (engine.guard?.() ?? engine);
  const deep = await engine.search(fen, { skill: 20, time: 700, depth: 20, initialFen, moves: [...moves] });
  return deep.bestmove ? deep : null;
}

// A won position must stay won: this says how much may be given away. Returns
// null when it is not won.
export const WON = 500;
export const winIn = deep => {
  if (!deep || !(deep.mate > 0 || (deep.mate == null && deep.cp >= WON))) return null;
  return { uci: deep.bestmove, cp: deep.cp, mate: deep.mate, depth: deep.depth, keep: deep.mate ? Infinity : 400 };
};
export const findWin = async (engine, fen, context) => winIn(await lookDeeper(engine, fen, context));

// What a move may really cost at the Adaptive level, in winning chances: a small
// step in a level game, a larger one while clearly ahead, next to nothing when
// behind. Against loose play (`loose`, 0 to 1) more of a lead may go, but never
// the balance. `care` (0 to 3) makes it stricter. Without this check a move that looks
// slightly worse to the wide search can lose a piece.
const chances = result => winPercent(score(result));
export function allowedLoss(before, care = 0, loose = 0) {
  const ahead = before >= 70, room = before - (ahead ? 61 - 11 * loose : 45 - 2 * loose);
  return Math.max(2.5, Math.min((ahead ? 9 : 7) + (ahead ? 16 : 4) * loose, room)) / (1 + care / 3 * (1 - loose / 2));
}
export async function isSafe(engine, fen, uci, deep, { initialFen, moves = [], care = 0, loose = 0 } = {}) {
  if (uci === deep.bestmove) return true;
  const board = new Chess(fen);
  board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (board.isCheckmate()) return true;
  const before = chances(deep), allowed = allowedLoss(before, care, loose);
  if (board.isDraw()) return before - 50 <= allowed;
  engine = await (engine.guard?.() ?? engine);
  const reply = await engine.search(board.fen(), { skill: 20, time: 450, depth: 18, initialFen: initialFen || fen, moves: [...moves, uci] });
  return before - (100 - chances(reply)) <= allowed;
}

// Looks at the position after the chosen move: does it still win?
export async function keepsWin(engine, fen, uci, win, { initialFen, moves = [] } = {}) {
  if (uci === win.uci) return true;
  if (win.mate) return false;
  const board = new Chess(fen);
  board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (board.isCheckmate()) return true;
  if (board.isDraw()) return false;
  engine = await (engine.guard?.() ?? engine);
  const reply = await engine.search(board.fen(), { skill: 20, time: 500, depth: 18, initialFen: initialFen || fen, moves: [...moves, uci] });
  return -reply.cp >= win.keep;
}

// Replaces a strong pick by a weaker one when the average runs above the
// target. Returns null when the strong pick should stand.
export function easeOff(fen, result, { mean, count }, { target = PACE.target, rng = Math.random, used = () => 0, keep = -Infinity, taste = null, weakest = 36, floor = 37, gentle = false } = {}) {
  if (mean == null || count < 2 || mean <= target || result.mate != null) return null;
  const candidates = (result.candidates || []).filter(candidate => candidate.mate == null || candidate.mate > 0);
  if (candidates.length < 2) return null;
  const best = Math.max(...candidates.map(score));
  // Slips belong in equal or better positions. Behind, the advice is serious:
  // a lost game is no fun, and every move in it counts as accurate anyway.
  // Gentle: without a clear lead only small steps, so that many of them fit into
  // a game. One big slip early on would decide it and leave nothing to give.
  const small = gentle && winPercent(best) < 60;
  const mildest = small ? Math.max(weakest, 70) : weakest;
  const wanted = Math.max(small ? 76 : 40, target - (mean - target) * Math.min(count, 8));
  const pool = candidates
    .map(candidate => ({ ...candidate, accuracy: accuracyOf(best, score(candidate)) }))
    .filter(candidate => candidate.mate == null && candidate.cp >= keep && winPercent(candidate.cp) >= floor && candidate.accuracy >= mildest && candidate.accuracy <= 92);
  if (!pool.length) return null;
  const board = new Chess(fen);
  const lively = move => {
    const played = board.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] }); board.undo();
    if (taste) return taste(played);
    return 1 + (played.captured ? 0.6 : 0) + (played.san.includes('+') ? 0.8 : 0) + ('cdef'.includes(move[2]) ? 0.3 : 0);
  };
  const weights = pool.map(candidate => lively(candidate.move) * Math.exp(-Math.abs(candidate.accuracy - wanted) / 6) / (1 + 2 * used(candidate.move)));
  let roll = rng() * weights.reduce((a, b) => a + b, 0), chosen = pool.at(-1);
  for (let i = 0; i < pool.length; i++) { roll -= weights[i]; if (roll < 0) { chosen = pool[i]; break; } }
  const loss = Math.min(1000, best - chosen.cp), engineMove = result.bestmove;
  const san = board.move({ from: engineMove.slice(0, 2), to: engineMove.slice(2, 4), promotion: engineMove[4] }).san;
  return {
    uci: chosen.move, cp: chosen.cp, mate: chosen.mate, depth: chosen.depth, loss,
    mistakeType: loss > 150 ? 'bad' : 'miss',
    reason: `Sengaja tidak sempurna (rugi ${(loss / 100).toFixed(1).replace('.', ',')} pion). Langkah engine: ${san}.`,
  };
}
