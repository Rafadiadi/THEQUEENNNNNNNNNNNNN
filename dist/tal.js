import { Chess } from './vendor/chess.js';
import { TASTE } from './tal-taste.js';
import { moveEvidence } from './game-corpus.js';

const values = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const names = { p: 'pion', n: 'kuda', b: 'gajah', r: 'benteng', q: 'menteri', k: 'raja' };
const budgets = { 0: 260, 5: 140, 12: 75, 20: 45, sacrifice: 45 };
const penalties = { 0: 85, 5: 48, 12: 26, 20: 18, sacrifice: 18 };

let gamesPromise;

// Every move Tal played in this exact position, at any point of a game.
export async function talHistory(fen) {
  gamesPromise ??= import('./data/tal-games.js').then(module => module.default).catch(() => ({}));
  const entry = (await gamesPromise)[fen.split(' ').slice(0, 4).join(' ')];
  return entry ? entry.split(' ').map(item => { const [move, count] = item.split(':'); return [move, Number(count) || 1]; }) : [];
}

const pieces = board => board.board().flat().filter(Boolean);
const uciMove = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });

function scoreValue(candidate) {
  if (candidate.mate > 0) return 100000 - candidate.mate * 10;
  if (candidate.mate < 0) return -100000 + Math.abs(candidate.mate) * 10;
  return candidate.cp;
}

function threats(board, color) {
  return pieces(board).filter(piece => piece.color !== color && values[piece.type] >= 3 && board.isAttacked(piece.square, color));
}

function kingPressure(board, color) {
  const king = pieces(board).find(piece => piece.type === 'k' && piece.color !== color);
  if (!king) return 0;
  const file = king.square.charCodeAt(0) - 97;
  const rank = Number(king.square[1]);
  let count = 0;
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
      const f = file + x;
      const r = rank + y;
      if (f >= 0 && f < 8 && r >= 1 && r <= 8 && board.isAttacked(String.fromCharCode(97 + f) + r, color)) count++;
    }
  }
  return count;
}

function enemyHalfActivity(board, color) {
  const squares = color === 'w'
    ? ['c5', 'd5', 'e5', 'f5', 'g5', 'c6', 'd6', 'e6', 'f6', 'g6', 'f7', 'g7', 'h7']
    : ['c4', 'd4', 'e4', 'f4', 'g4', 'c3', 'd3', 'e3', 'f3', 'g3', 'f2', 'g2', 'h2'];
  return squares.filter(sq => board.isAttacked(sq, color)).length;
}

export function classifySacrifice(boardAfter, move, enemy) {
  if (!boardAfter.isAttacked(move.to, enemy)) return null;
  const movedVal = values[move.piece] || 0;
  const capturedVal = move.captured ? (values[move.captured] || 0) : 0;
  const diff = movedVal - capturedVal;
  if (move.piece === 'q' && diff >= 3) return 'queen';
  if (move.piece === 'r' && diff >= 2) return 'exchange';
  if (['n', 'b'].includes(move.piece) && diff >= 2) return 'piece';
  if (move.piece === 'p' && !move.captured && ['d', 'e', 'f', 'g', 'h'].includes(move.to[0])) return 'gambit';
  return null;
}

const fileOf = square => square.charCodeAt(0) - 97, rankOf = square => Number(square[1]) - 1;
const distance = (a, b) => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));

// What a move does, in the terms scripts/learn-tal.mjs weighs against the moves
// Tal really chose. `board` is the position after the move.
export function talFeatures(board, move) {
  const own = move.color, army = pieces(board);
  const king = army.find(piece => piece.type === 'k' && piece.color !== own).square;
  const officers = army.filter(piece => !['p', 'k'].includes(piece.type)).length;
  const phase = officers <= 6 ? 'end' : 'mid';
  const forward = (rankOf(move.to) - rankOf(move.from)) * (own === 'w' ? 1 : -1);
  const closer = distance(move.from, king) - distance(move.to, king);
  const features = { [`${phase}-${move.piece}`]: 1, forward: Math.sign(forward), closer: Math.sign(closer) };
  if (move.piece !== 'p' && move.piece !== 'k') features.near = Math.max(0, 4 - distance(move.to, king));
  if (move.piece === 'p') {
    if (Math.abs(fileOf(move.to) - fileOf(king)) <= 2) features.storm = 1;
    if (forward === 2) features.leap = 1;
    if ('de'.includes(move.to[0])) features.center = 1;
  }
  if (move.captured) {
    features.capture = 1;
    if (values[move.captured] === values[move.piece]) features.trade = 1;
    if (move.piece === 'q' && move.captured === 'q') features.queens = 1;
  }
  if (move.san.includes('+')) features.check = 1;
  if (board.isAttacked(move.to, own === 'w' ? 'b' : 'w')) features.offered = 1;
  if (move.san.startsWith('O-O')) features[move.san.startsWith('O-O-O') ? 'long' : 'short'] = 1;
  return features;
}

/**
 * Selects moves inspired by Mikhail Tal ("The Magician from Riga"), combining:
 * - `history`: what Tal played here in 2,431 real games, first move to last
 *   (dist/data/tal-games.js, read with talHistory)
 * - Elsewhere, the kinds of moves he preferred in those games (dist/tal-taste.js)
 * - High preference for intuitive sacrifices (piece/exchange/queen/gambit) that
 *   open lines, smash king shelter, or seize tactical initiative.
 * - Optional game data (`corpus`): a lift for surprising moves that score well
 *   and a smaller one for moves people really play. Both rank below Tal's own
 *   book and act only inside the evaluation budget.
 * - Optional `variety` ({ rng, budget, spread, used }): draws among the moves
 *   instead of always taking the first, and avoids ones used in earlier games.
 */
export function chooseTal(fen, result, { skill = 20, ply = 0, corpus = null, variety = null, history = [], learned = true } = {}) {
  const before = new Chess(fen);
  const color = before.turn();
  const enemy = color === 'w' ? 'b' : 'w';
  const bookEntries = history;
  const bookMap = new Map(bookEntries);
  const bookTotal = bookEntries.reduce((sum, [, count]) => sum + count, 0);

  const oldThreats = new Set(threats(before, color).map(piece => piece.square));
  const oldPressure = kingPressure(before, color);
  const oldActivity = enemyHalfActivity(before, color);
  const kingTargets = color === 'w' ? new Set(['f7', 'g7', 'h7', 'e6', 'f6', 'g6']) : new Set(['f2', 'g2', 'h2', 'e3', 'f3', 'g3']);

  const candidates = [];
  for (const candidate of result.candidates || []) {
    try {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(candidate.move) || !Number.isFinite(candidate.cp)) continue;
      const board = new Chess(fen);
      const played = board.move(uciMove(candidate.move));
      candidates.push({ ...candidate, board, played, value: scoreValue(candidate) });
    } catch {}
  }

  if (!candidates.length) {
    return {
      uci: result.bestmove,
      cp: result.cp,
      mate: result.mate,
      depth: result.depth,
      reason: 'Langkah tajam bergaya Mikhail Tal sesuai evaluasi posisi.',
      loss: 0,
      sacrifice: null,
    };
  }

  const best = candidates.reduce((a, b) => (a.value >= b.value ? a : b));
  const budget = variety?.budget ?? budgets[skill] ?? budgets[20];
  let eligible = candidates.filter(candidate => {
    if (best.mate > 0) return candidate.mate > 0 && candidate.mate <= best.mate;
    if (best.mate < 0) return candidate.mate < 0 && candidate.value === best.value;
    return candidate.mate == null && best.cp - candidate.cp <= budget;
  });
  if (!eligible.length) eligible = [best];

  for (const candidate of eligible) {
    const { board, played: move } = candidate;
    const uci = candidate.move;
    const check = move.san.includes('+') || move.san.includes('#');
    const sacType = classifySacrifice(board, move, enemy);
    const freshThreats = threats(board, color).filter(piece => !oldThreats.has(piece.square));
    const deltaPressure = Math.max(0, kingPressure(board, color) - oldPressure);
    const deltaActivity = Math.max(0, enemyHalfActivity(board, color) - oldActivity);
    const threatScore = freshThreats.reduce((sum, piece) => sum + (piece.type === 'q' ? 2.8 : piece.type === 'r' ? 1.8 : 1.0), 0);
    const hitsKingShelter = kingTargets.has(move.to) && (move.captured || check || deltaPressure > 0);
    const bookCount = bookMap.get(uci) || 0;
    const bookBonus = bookCount > 0 ? 3 + (bookCount / Math.max(1, bookTotal)) * 5 : 0;

    const evidence = moveEvidence(corpus, uci);
    const dataBonus = (evidence.rare ? 2.2 : 0) + (evidence.played ? 1.2 * evidence.played / (evidence.games + 4) : 0);

    let sacBonus = 0;
    if (sacType === 'queen') sacBonus = check || deltaPressure > 0 ? 6.0 : 3.2;
    else if (sacType === 'piece') sacBonus = check || deltaPressure > 0 || hitsKingShelter ? 5.2 : 3.4;
    else if (sacType === 'exchange') sacBonus = 4.2;
    else if (sacType === 'gambit') sacBonus = 2.0;

    const taste = learned ? Object.entries(talFeatures(board, move)).reduce((sum, [name, amount]) => sum + amount * (TASTE[name] || 0), 0) : 0;
    // The learned taste says what Tal liked; the attacking rules only lean on
    // it. With these shares the pick matched his real move most often while
    // sacrifices stay common (scripts/learn-tal.mjs prints the match).
    const lean = learned ? 0.2 : 1, daring = learned ? 0.4 : 1;

    let styleScore = bookBonus
      + dataBonus
      + daring * sacBonus
      + (move.san.includes('#') ? 20 : 0)
      + taste * 1.2
      + lean * ((check ? 3.4 : 0)
        + (hitsKingShelter ? 2.4 : 0)
        + deltaPressure * 1.15
        + threatScore * 1.05
        + deltaActivity * 0.4
        + (move.san === 'O-O-O' ? 1.6 : move.san === 'O-O' ? 0.6 : 0));

    let reason;
    if (move.san.includes('#')) {
      reason = 'Kombinasi skakmat brilian khas Mikhail Tal.';
    } else if (sacType === 'queen') {
      reason = 'Pengorbanan menteri ala Mikhail Tal untuk membongkar raja lawan.';
    } else if (sacType === 'piece') {
      reason = 'Pengorbanan perwira khas Tal demi membuka lajur serangan dan inisiatif.';
    } else if (sacType === 'exchange') {
      reason = 'Pengorbanan kualitas (exchange sacrifice) ala Tal untuk dominasi dinamis.';
    } else if (bookCount > 0) {
      reason = `Langkah asli Mikhail Tal di posisi ini (dimainkan ${bookCount}× dalam 2.431 partainya).`;
    } else if (evidence.rare) {
      reason = 'Langkah kejutan: jarang dipilih orang, tetapi hasilnya baik di data partai.';
    } else if (hitsKingShelter || deltaPressure > 0) {
      reason = 'Serangan langsung ke pertahanan raja ala The Magician from Riga.';
    } else if (check) {
      reason = 'Skak tajam untuk merebut tempo dan memaksa komplikasi.';
    } else if (freshThreats.length) {
      reason = `Tekanan taktis ke ${names[freshThreats.sort((a, b) => values[b.type] - values[a.type])[0].type]} lawan demi inisiatif.`;
    } else {
      reason = 'Mengaktifkan perwira ke wilayah lawan untuk menyiapkan pengorbanan.';
    }

    candidate.loss = Math.max(0, best.cp - candidate.cp);
    candidate.preference = styleScore - candidate.loss / (penalties[skill] ?? 18);
    candidate.reason = reason;
    candidate.sacrifice = sacType;
  }

  eligible.sort((a, b) => b.preference - a.preference || b.value - a.value);
  let selected = eligible[0];
  if (variety && best.mate == null) {
    const weights = eligible.map(candidate => Math.exp((candidate.preference - selected.preference) / variety.spread) / (1 + 2 * variety.used(candidate.move)));
    let roll = variety.rng() * weights.reduce((a, b) => a + b, 0);
    selected = eligible.find((_, i) => (roll -= weights[i]) < 0) || selected;
  }
  return {
    uci: selected.move,
    cp: selected.cp,
    mate: selected.mate,
    depth: selected.depth,
    reason: selected.reason,
    loss: selected.loss,
    preference: selected.preference,
    sacrifice: selected.sacrifice,
  };
}
