import { Chess } from './vendor/chess.js';
import { detectPhase, isPassedPawn } from './nakamura.js';
import { sampleStyleCandidate } from './humanize.js';

const budgets = { 0: 115, 5: 80, 12: 45 };
const uciPattern = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const centralSquares = ['c4', 'd4', 'e4', 'f4', 'c5', 'd5', 'e5', 'f5'];
const pieces = board => board.board().flat().filter(Boolean);
const moveFromUci = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
const centerDistance = square => Math.abs(square.charCodeAt(0) - 100.5) + Math.abs(Number(square[1]) - 4.5);
let bookPromise;

export async function petrosianHistory(board) {
  bookPromise ??= import('./data/petrosian-book.js').then(module => module.default).catch(() => ({}));
  const book = await bookPromise;
  return book[board.fen().split(' ').slice(0, 4).join(' ')] || [];
}

function defensivePressure(board, color, enemy) {
  const army = pieces(board);
  const king = army.find(piece => piece.color === color && piece.type === 'k');
  const file = king.square.charCodeAt(0);
  const rank = Number(king.square[1]);
  let pressure = 0;
  for (let f = Math.max(97, file - 1); f <= Math.min(104, file + 1); f++) {
    for (let r = Math.max(1, rank - 1); r <= Math.min(8, rank + 1); r++) {
      const square = String.fromCharCode(f) + r;
      if (board.isAttacked(square, enemy)) pressure += square === king.square ? 3 : 1;
    }
  }
  const loose = army.filter(piece => piece.color === color && 'nbrq'.includes(piece.type))
    .filter(piece => board.isAttacked(piece.square, enemy) && !board.isAttacked(piece.square, color)).length;
  return pressure + 1.5 * loose;
}

function exchangeFromLine(board, candidate, played) {
  if (played.piece !== 'r') return false;
  const [first, reply, continuation] = (candidate.pv || '').trim().split(/\s+/);
  if (first !== candidate.move || !uciPattern.test(reply || '')) return false;
  if (reply.slice(2, 4) !== played.to || !'bn'.includes(board.get(reply.slice(0, 2))?.type || '-')) return false;
  if (played.captured === 'b' || played.captured === 'n') return true;
  if (!uciPattern.test(continuation || '')) return false;
  try {
    board.move(moveFromUci(reply));
    return ['b', 'n'].includes(board.move(moveFromUci(continuation)).captured);
  } catch {
    return false;
  }
}

export function choosePetrosian(fen, result, { skill = 20, ply = 0, history = [], rng } = {}) {
  const baseline = {
    uci: result.bestmove, cp: result.cp, mate: result.mate, depth: result.depth,
    loss: 0, reason: 'Mempertahankan langkah terbaik yang ditemukan Reckless.'
  };
  const engineCandidates = result.candidates || [];
  if (skill === 20 || result.mate != null || !Number.isFinite(result.cp) || engineCandidates.some(candidate => candidate.mate > 0)) return baseline;

  const before = new Chess(fen);
  const color = before.turn();
  const enemy = color === 'w' ? 'b' : 'w';
  const phase = detectPhase(before, ply);
  const initialPressure = defensivePressure(before, color, enemy);
  const historical = new Map(history);
  const total = history.reduce((sum, [, count]) => sum + count, 0);
  const bestCp = Math.max(result.cp, ...engineCandidates.filter(candidate => candidate.mate == null && Number.isFinite(candidate.cp)).map(candidate => candidate.cp));
  const candidates = [];

  for (const candidate of engineCandidates) {
    if (!uciPattern.test(candidate.move) || !Number.isFinite(candidate.cp) || candidate.mate != null) continue;
    const loss = Math.max(0, bestCp - candidate.cp);
    if (loss > (budgets[skill] ?? 0)) continue;
    try {
      const after = new Chess(fen);
      const played = after.move(moveFromUci(candidate.move));
      const pressureDrop = initialPressure - defensivePressure(after, color, enemy);
      const count = historical.get(candidate.move) || 0;
      const castle = played.san.startsWith('O-O');
      const develops = 'bn'.includes(played.piece) && played.from[1] === (color === 'w' ? '1' : '8');
      const blockade = pieces(after).some(piece => piece.color === enemy && piece.type === 'p' &&
        piece.square[0] === played.to[0] && Number(played.to[1]) - Number(piece.square[1]) === (enemy === 'w' ? 1 : -1) &&
        isPassedPawn(after, piece.square, enemy));
      const kingActivity = phase === 'endgame' && played.piece === 'k' &&
        !pieces(after).some(piece => piece.color === enemy && piece.type === 'q') &&
        centerDistance(played.to) < centerDistance(played.from);
      const centerGain = centralSquares.filter(square => !before.isAttacked(square, color) && after.isAttacked(square, color)).length;
      const exchange = pressureDrop > 0 && loss <= 45 && exchangeFromLine(after, candidate, played);

      const score = -loss / 25 + (phase === 'endgame' ? .7 : 1.4) * pressureDrop +
        (phase === 'opening' ? (castle ? 2 : 0) + (develops ? 1 : 0) + .25 * centerGain : 0) +
        (blockade ? 2.5 : 0) + (kingActivity ? 2 : 0) + (exchange ? 1.5 : 0) +
        (count ? 1.25 + 2 * Math.sqrt(count / total) : 0);
      let reason = 'Menjaga koordinasi buah dan membatasi ruang gerak lawan.';
      if (exchange) reason = 'Variasi engine menunjukkan pertukaran benteng untuk buah ringan sambil mengurangi tekanan.';
      else if (pressureDrop >= 2) reason = 'Mengurangi tekanan lawan pada area raja dan buah sendiri.';
      else if (blockade) reason = 'Memblokade pion bebas lawan.';
      else if (kingActivity) reason = 'Mendekatkan raja ke pusat untuk endgame.';
      else if (castle) reason = 'Rokade untuk mengamankan raja.';
      else if (phase === 'opening' && develops) reason = 'Mengembangkan buah sambil menjaga kendali pusat.';
      if (count) reason += ` Petrosian memainkan langkah ini ${count} kali pada posisi ini dalam arsip.`;
      candidates.push({ ...candidate, uci: candidate.move, loss, score, reason });
    } catch {
      // Ignore invalid engine candidates.
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.loss - b.loss);
  return sampleStyleCandidate(candidates, candidate => candidate.score, rng) || baseline;
}
