import { Chess } from './vendor/chess.js';

const value = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// Material the side to move wins on one square when both sides capture with
// the least valuable piece and may stop at any time. Uses legal moves, so
// pinned defenders and exposed kings are respected.
function exchange(board, square, captures = null) {
  const options = (captures || board.moves({ verbose: true })).filter(move => move.captured && move.to === square);
  if (!options.length) return 0;
  const move = options.reduce((a, b) => (value[b.piece] < value[a.piece] ? b : a));
  board.move({ from: move.from, to: move.to, promotion: move.promotion });
  const reply = exchange(board, square);
  board.undo();
  return Math.max(0, value[move.captured] - reply);
}

function offers(board) {
  const captures = board.moves({ verbose: true }).filter(move => move.captured);
  return new Map([...new Set(captures.map(move => move.to))].map(square => [square, exchange(board, square, captures)]));
}

// What already hangs before the move, seen by letting the opponent move first.
function alreadyLoose(fen) {
  const fields = fen.split(' ');
  fields[1] = fields[1] === 'w' ? 'b' : 'w';
  fields[3] = '-';
  try { return offers(new Chess(fields.join(' '))); } catch { return new Map(); }
}

// Pawns' worth of material the move newly gives up (2 = the exchange, 3 = a
// minor piece), or 0. A piece that was lost anyway is not a sacrifice. This
// says nothing about soundness: that is the engine's judgement.
export function sacrificeFinder(fen) {
  const before = new Chess(fen);
  let loose;
  return uci => {
    let played;
    try { played = before.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return 0; }
    try {
      const won = (played.captured ? value[played.captured] : 0) + (played.promotion ? value[played.promotion] - 1 : 0);
      let most = 0;
      for (const [square, gain] of offers(before)) {
        if (gain - won < 2 || gain <= most) continue;
        loose ??= alreadyLoose(fen);
        if ((loose.get(square === played.to ? played.from : square) || 0) >= gain) continue;
        most = gain;
      }
      return most ? most - won : 0;
    } finally { before.undo(); }
  };
}

// Checks one move with two deeper single-line searches: the position before and
// after it. Answers are kept, so advice and the later celebration agree.
export class SacrificeJudge {
  constructor(engine) { this.engine = engine; this.answers = new Map(); }
  confirm(fen, uci, { initialFen, moves = [], engine = this.engine } = {}) {
    const key = `${initialFen || fen} ${moves.join(' ')} ${uci} ${fen}`;
    if (this.answers.has(key)) return this.answers.get(key);
    const answer = this.judge(fen, uci, { initialFen: initialFen || fen, moves, engine });
    this.answers.set(key, answer);
    if (this.answers.size > 200) this.answers.delete(this.answers.keys().next().value);
    answer.catch(() => { this.answers.delete(key); this.before = null; });
    return answer;
  }
  // Sorts the sacrifices among analysed candidates into sound and refuted ones.
  async review(fen, result, context = {}) {
    const sound = new Set(), refuted = new Set();
    if (result.mate != null || (context.moves || []).length < 4) return { sound, refuted };
    const find = sacrificeFinder(fen);
    const offered = (result.candidates || [])
      .filter(candidate => candidate.mate == null && result.cp - candidate.cp <= 100 && candidate.cp >= -110 && find(candidate.move) >= 2)
      .sort((a, b) => b.cp - a.cp).slice(0, 3);
    for (const { move } of offered) {
      if (await this.confirm(fen, move, context)) { sound.add(move); break; }
      refuted.add(move);
    }
    return { sound, refuted };
  }
  async judge(fen, uci, { initialFen, moves, engine }) {
    engine = await (engine.guard?.() ?? engine);
    const sacrificed = sacrificeFinder(fen)(uci);
    if (sacrificed < 2) return false;
    const board = new Chess(fen);
    board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (board.isCheckmate()) return true;
    const search = { skill: 20, time: 500, depth: 18, initialFen };
    // Several sacrifices in one position share the search of that position.
    const key = `${initialFen} ${moves.join(' ')} ${fen} ${engine.name}`;
    if (this.before?.key !== key) this.before = { key, search: engine.search(fen, { ...search, moves: [...moves] }) };
    const [before, after] = await Promise.all([
      this.before.search,
      board.isDraw() ? { cp: 0 } : engine.search(board.fen(), { ...search, moves: [...moves, uci] }),
    ]);
    return isBrilliant(sacrificed, before.cp, -after.cp);
  }
}

// Brilliant: a real sacrifice that keeps a good position which was not already
// decided. Scores are centipawns for the player who moved.
export function isBrilliant(sacrificed, before, after) {
  return sacrificed >= 2 && before < 700 && after >= -50 && before - after <= 40;
}
