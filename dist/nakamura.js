import { Chess } from './vendor/chess.js';
import { openingMotif } from './nakamura-openings.js';
import { sampleStyleCandidate } from './humanize.js';

const values = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const names = { p: 'pion', n: 'kuda', b: 'gajah', r: 'benteng', q: 'menteri', k: 'raja' };
const budgets = { 0: 200, 5: 100, 12: 50, 20: 0 };
const penalties = { 0: 75, 5: 40, 12: 22, 20: 14 };

const pieces = board => board.board().flat().filter(Boolean);
const uciMove = uci => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });

function scoreValue(candidate) {
  if (candidate.mate > 0) return 100000 - candidate.mate * 10;
  if (candidate.mate < 0) return -100000 + Math.abs(candidate.mate) * 10;
  return candidate.cp;
}

export function detectPhase(board, ply = 0) {
  const all = pieces(board);
  const nonKingPawn = all.filter(piece => !['k', 'p'].includes(piece.type));
  const hasQueen = nonKingPawn.some(piece => piece.type === 'q');
  if (nonKingPawn.length <= 6 || (!hasQueen && nonKingPawn.length <= 8)) return 'endgame';
  const absolutePly = (Number(board.fen().split(' ')[5]) - 1) * 2 + (board.turn() === 'b' ? 1 : 0);
  if (Math.max(ply, absolutePly) < 14 && all.length >= 24) return 'opening';
  return 'middlegame';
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

function centerActivity(board, color) {
  const targets = ['c4', 'd4', 'e4', 'f4', 'c5', 'd5', 'e5', 'f5', ...(color === 'w' ? ['c6', 'd6', 'e6', 'f6'] : ['c3', 'd3', 'e3', 'f3'])];
  return targets.filter(square => board.isAttacked(square, color)).length;
}

function isOpenFile(board, fileChar, color) {
  for (let rank = 1; rank <= 8; rank++) {
    const piece = board.get(fileChar + rank);
    if (piece?.type === 'p' && piece.color === color) return false;
  }
  return true;
}

function kingCenterDistance(square) {
  const f = square.charCodeAt(0) - 97;
  const r = Number(square[1]) - 1;
  return Math.abs(f - 3.5) + Math.abs(r - 3.5);
}

export function isPassedPawn(board, square, color) {
  const pawn = board.get(square);
  if (pawn?.type !== 'p' || pawn.color !== color) return false;
  return !pieces(board).some(piece => piece.type === 'p' && piece.color !== color
    && Math.abs(piece.square.charCodeAt(0) - square.charCodeAt(0)) <= 1
    && (color === 'w' ? Number(piece.square[1]) > Number(square[1]) : Number(piece.square[1]) < Number(square[1])));
}

const WHITE_NAKAMURA_OPENING = new Set(['e2e4', 'c2c4', 'g1f3', 'f1b5', 'g2g3', 'f1g2', 'e1g1', 'd2d3', 'b1c3']);
const BLACK_NAKAMURA_OPENING = new Set(['c7c5', 'g7g6', 'g8f6', 'f8g7', 'e7e5', 'd7d6', 'b8c6', 'e8g8', 'c7c6']);

/**
 * Selects moves inspired by Hikaru Nakamura across all phases:
 * - Opening: flexible/anti-theory systems (KID/Modern, Sicilian, English/KIA/Ruy Lopez)
 * - Middlegame: pragmatic calculation, tension, active coordination, and "swindle" resilience when behind
 * - Endgame: active rooks/kings, pawn advancement, and drawing resourcefulness when defending
 */
export function chooseNakamura(fen, result, { skill = 20, ply = 0, corpus = null, rng } = {}) {
  const before = new Chess(fen);
  const color = before.turn();
  const enemy = color === 'w' ? 'b' : 'w';
  const phase = detectPhase(before, ply);
  const oldThreats = new Set(threats(before, color).map(piece => piece.square));
  const oldPressure = kingPressure(before, color);
  const oldActivity = centerActivity(before, color);
  const attackers = new Set(pieces(before).filter(piece => piece.color === color).flatMap(piece => before.attackers(piece.square, enemy)));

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
      reason: 'Pilihan praktis bergaya Nakamura sesuai evaluasi posisi.',
      loss: 0,
      phase,
    };
  }

  let best = candidates.reduce((a, b) => (a.value >= b.value ? a : b));
  const budget = budgets[skill] ?? budgets[20];
  let eligible = candidates.filter(candidate => {
    if (best.mate > 0) return candidate.mate > 0 && candidate.mate <= best.mate;
    if (best.mate < 0) return candidate.mate < 0 && candidate.value === best.value;
    return candidate.mate == null && best.cp - candidate.cp <= budget;
  });
  if (!eligible.length) eligible = [best];
  // A partial, deeper MultiPV iteration can end with a newer bestmove than
  // the last complete candidate set. Maksimal keeps that final choice.
  if (skill === 20 && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(result.bestmove || '') && Number.isFinite(result.cp)) {
    try {
      const board = new Chess(fen);
      const played = board.move(uciMove(result.bestmove));
      const final = { move:result.bestmove, cp:result.cp, mate:result.mate, depth:result.depth, board, played, value:scoreValue(result) };
      eligible = candidates.filter(candidate => candidate.depth === final.depth && candidate.value === final.value);
      if (!eligible.some(candidate => candidate.move === final.move)) eligible.push(final);
      best = final;
    } catch {}
  }

  const trailing = best.mate < 0 || (best.mate == null && best.cp <= -50);
  const leading = best.mate > 0 || (best.mate == null && best.cp >= 150);

  for (const candidate of eligible) {
    const { board, played: move } = candidate;
    const uci = candidate.move;
    const freshThreats = threats(board, color).filter(piece => !oldThreats.has(piece.square));
    const deltaPressure = Math.max(0, kingPressure(board, color) - oldPressure);
    const deltaActivity = Math.max(0, centerActivity(board, color) - oldActivity);
    const capturesAttacker = Boolean(move.captured && attackers.has(move.to));
    const check = move.san.includes('+') || move.san.includes('#');
    const threatScore = freshThreats.reduce((sum, piece) => sum + (piece.type === 'q' ? 2.6 : piece.type === 'r' ? 1.7 : 1.0), 0);
    const isCastle = move.san === 'O-O' || move.san === 'O-O-O';
    const queenSwap = move.piece === 'q' && move.captured === 'q';
    let styleScore = 0;
    let reason = '';

    if (move.san.includes('#')) {
      styleScore += 20;
      reason = 'Menuntaskan peluang taktis dengan skakmat.';
    } else if (phase === 'opening') {
      const signatureSet = color === 'w' ? WHITE_NAKAMURA_OPENING : BLACK_NAKAMURA_OPENING;
      const isSignature = signatureSet.has(uci);
      const motif = openingMotif(before, uci);
      const isFianchetto = (move.piece === 'p' && ['g3', 'g6', 'b3', 'b6'].includes(move.to))
        || (move.piece === 'b' && ['g2', 'g7', 'b2', 'b7', 'b5', 'b4'].includes(move.to));
      const prematureQueen = move.piece === 'q' && ply < 10 && !move.captured && !check;
      styleScore += (isSignature ? 2.6 : 0) + (isFianchetto ? 1.5 : 0) + (isCastle ? 2.2 : 0) + deltaActivity * 0.4 + (check ? 1.5 : 0) - (prematureQueen ? 2.0 : 0);
      if (motif) styleScore += 1.5;

      if (isSignature || isFianchetto) reason = 'Opening fleksibel ala Nakamura: hindari teori kaku dan ciptakan posisi dinamis.';
      else if (isCastle) reason = 'Amankan raja lebih awal sebelum membuka komplikasi ala Nakamura.';
      else reason = 'Penempatan bidak fleksibel untuk menyiapkan pertarungan middlegame.';
      if (motif) reason = `Motif ${motif}: setup fleksibel dari contoh repertoar Nakamura yang tetap diperiksa engine.`;
    } else if (phase === 'endgame') {
      const seventhRank = (color === 'w' && move.to[1] === '7') || (color === 'b' && move.to[1] === '2');
      const rookOpenFile = move.piece === 'r' && isOpenFile(board, move.to[0], color);
      const rookSeventh = move.piece === 'r' && seventhRank;
      const queensPresent = pieces(before).some(piece => piece.type === 'q');
      const kingStep = move.piece === 'k' && !queensPresent ? Math.max(0, kingCenterDistance(move.from) - kingCenterDistance(move.to)) : 0;
      const pawnPush = move.piece === 'p' ? (color === 'w' ? Number(move.to[1]) >= 6 : Number(move.to[1]) <= 3) || Boolean(move.promotion) : false;
      const passedPush = pawnPush && (Boolean(move.promotion) || isPassedPawn(board, move.to, color));
      const pawnSwapWhenDefending = trailing && move.piece === 'p' && move.captured === 'p';

      styleScore += (rookSeventh ? 3.2 : 0)
        + (rookOpenFile ? 1.8 : 0)
        + kingStep * 1.4
        + (passedPush ? 2.4 : pawnPush ? 0.8 : 0)
        + (check ? (trailing ? 3.8 : 1.8) : 0)
        + (pawnSwapWhenDefending ? 1.6 : 0)
        + threatScore * 0.7;

      if (trailing && check) reason = 'Resiliensi endgame: cari sumber daya pertahanan dan peluang remis melalui skak aktif.';
      else if (rookSeventh || rookOpenFile) reason = 'Endgame praktis: aktifkan benteng di file terbuka atau semi-terbuka, atau baris ketujuh.';
      else if (passedPush) reason = 'Konversi endgame praktis: dorong pion bebas untuk memaksa lawan bertahan.';
      else if (pawnPush) reason = 'Majukan pion untuk memperbaiki ruang dan menciptakan peluang endgame.';
      else if (kingStep > 0) reason = 'Aktifkan raja ke pusat papan sesuai teknik endgame Nakamura.';
      else reason = 'Pertahankan tekanan praktis di endgame tanpa memberi ruang bernapas.';
    } else {
      // Middlegame: Pragmatic Tactician & Swindler
      const suppressQueenSwapPositional = trailing && queenSwap;
      const avoidTradeWhenBehind = trailing ? (queenSwap ? -6.5 : move.captured && !capturesAttacker ? -0.8 : 0.4) : 0;
      const simplifyWhenAhead = leading && move.captured ? 1.2 : 0;
      const activeDefense = !suppressQueenSwapPositional && (before.isCheck() || before.isAttacked(move.from, enemy)) && (check || move.captured || freshThreats.length) ? 1.5 : 0;
      const attackerBonus = capturesAttacker && !suppressQueenSwapPositional ? 2.8 : 0;

      styleScore += (check ? (trailing ? 4.0 : 3.0) : 0)
        + attackerBonus
        + (suppressQueenSwapPositional ? 0 : threatScore * (trailing ? 1.25 : 1.0))
        + (suppressQueenSwapPositional ? 0 : deltaPressure * (trailing ? 1.0 : 0.75))
        + (suppressQueenSwapPositional ? 0 : deltaActivity * 0.35)
        + (isCastle ? 1.2 : 0)
        + activeDefense
        + avoidTradeWhenBehind
        + simplifyWhenAhead;

      if (trailing && !queenSwap && (check || freshThreats.length || deltaPressure)) {
        reason = 'Pertahanan ala Nakamura: pertahankan komplikasi dan pasang ancaman balik (swindle).';
      } else if (attackerBonus > 0) {
        reason = 'Menghancurkan penyerang sekaligus merebut inisiatif taktis ala Nakamura.';
      } else if (check) {
        reason = 'Skak taktis untuk menjaga tempo dan menguji perhitungan lawan.';
      } else if (freshThreats.length) {
        reason = `Gaya Nakamura: menekan ${names[freshThreats.sort((a, b) => values[b.type] - values[a.type])[0].type]} lawan dan menjaga ketegangan.`;
      } else if (leading && move.captured) {
        reason = 'Konversi pragmatis ala Nakamura: kurangi counterplay lawan saat unggul.';
      } else {
        reason = 'Koordinasi perwira praktis untuk menyiapkan komplikasi taktis.';
      }
    }

    candidate.loss = Math.max(0, best.cp - candidate.cp);
    candidate.preference = styleScore - candidate.loss / (penalties[skill] ?? 14);
    if (skill !== 20 && corpus?.status === 'ready') {
      const count = corpus.entries.find(row => row[0] === uci)?.[1] || 0;
      const total = corpus.totals[0];
      if (count && total > 0) {
        candidate.preference += 2 * Math.sqrt(count / total) * total / (total + 4);
        reason += ' Langkah ini pernah dimainkan Nakamura pada posisi yang sama.';
      }
    }
    candidate.reason = reason;
  }

  eligible.sort((a, b) => b.preference - a.preference || b.value - a.value);
  const selected = sampleStyleCandidate(eligible, candidate => candidate.preference, skill === 20 ? null : rng);
  return {
    uci: selected.move,
    cp: selected.cp,
    mate: selected.mate,
    depth: selected.depth,
    reason: selected.reason,
    loss: selected.loss,
    phase,
  };
}
