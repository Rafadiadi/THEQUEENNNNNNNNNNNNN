import { Chess } from './vendor/chess.js';
import { isBrilliant, sacrificeFinder } from './sacrifice.js';

export const LEVEL_PROFILES = {
  0: {
    name: 'Santai',
    level: 1,
    time: 350,
    depth: 12,
    multiPV: 18,
    maxLossCp: 280,
    missRate: 0.36,
    badRate: 0.28,
    missRange: [55, 114],
    badRange: [115, 280],
    cooldownMiss: 1,
    cooldownBad: 2,
    allowMateMissFrom: 2,
  },
  5: {
    name: 'Menengah',
    level: 2,
    time: 450,
    depth: 14,
    multiPV: 14,
    maxLossCp: 190,
    missRate: 0.24,
    badRate: 0.11,
    missRange: [45, 104],
    badRange: [105, 190],
    cooldownMiss: 2,
    cooldownBad: 3,
    allowMateMissFrom: 3,
  },
  12: {
    name: 'Menantang',
    level: 3,
    time: 650,
    depth: 16,
    multiPV: 10,
    maxLossCp: 125,
    missRate: 0.14,
    badRate: 0.04,
    missRange: [30, 74],
    badRange: [75, 125],
    cooldownMiss: 3,
    cooldownBad: 5,
    allowMateMissFrom: 4,
  },
  20: {
    name: 'Maksimal',
    level: 4,
    time: 1200,
    depth: 20,
    multiPV: 1,
    maxLossCp: 0,
    missRate: 0,
    badRate: 0,
    missRange: [0, 0],
    badRange: [0, 0],
    cooldownMiss: 0,
    cooldownBad: 0,
    allowMateMissFrom: Infinity,
  },
  sacrifice: {
    name: 'Sacrifice',
    level: 7,
    engineSkill: 20,
    time: 700,
    depth: 16,
    multiPV: 18,
    maxLossCp: 235,
    missRate: 0.28,
    badRate: 0.18,
    missRange: [55, 115],
    badRange: [116, 235],
    ordinaryRate: 0.55,
    ordinaryRange: [18, 54],
    cooldownMiss: 1,
    cooldownBad: 2,
    allowMateMissFrom: 2,
    preferSacrifice: true,
    focusWhenBehind: true,
  },
  // All engines together, see council.js. This profile only serves the search
  // that weakens the top side.
  heaven: {
    name: 'Heaven', level: 7, engineSkill: 20, time: 1200, depth: 20, multiPV: 1, maxLossCp: 0,
    missRate: 0, badRate: 0, missRange: [0, 0], badRange: [0, 0], cooldownMiss: 0, cooldownBad: 0, allowMateMissFrom: Infinity,
  },
  // Recommendations at the Sacrifice level: every sound sacrifice is
  // taken. Slips are not drawn here: pace.js steers the average accuracy.
  'sacrifice-coach': {
    name: 'Sacrifice',
    level: 7,
    engineSkill: 20,
    time: 900,
    depth: 16,
    multiPV: 40,
    maxLossCp: 100,
    missRate: 0,
    badRate: 0,
    missRange: [40, 100],
    badRange: [0, 0],
    ordinaryRate: 0.25,
    ordinaryRange: [15, 40],
    cooldownMiss: 2,
    cooldownBad: 6,
    allowMateMissFrom: 4,
    preferSacrifice: true,
    sacrificeRate: 1,
    focusWhenBehind: true,
    focusFromCp: -90,
    focusMissFactor: 0,
  },
};

export const VALID_SKILLS = [0, 5, 12, 20, 'adaptive', 'sacrifice', 'heaven'];

export function parseSkill(value, fallback = 20) {
  if (value === 'adaptive' || value === 'sacrifice' || value === 'heaven') return value;
  const numeric = Number(value);
  return [0, 5, 12, 20].includes(numeric) ? numeric : fallback;
}

export function getLevelProfile(skill) {
  if (skill === 'adaptive') return LEVEL_PROFILES[5];
  if (skill === 'sacrifice') return LEVEL_PROFILES.sacrifice;
  return Object.hasOwn(LEVEL_PROFILES, skill) ? LEVEL_PROFILES[skill] : LEVEL_PROFILES[20];
}

function scoreValue(candidate) {
  if (candidate.mate > 0) return 100000 - candidate.mate * 10;
  if (candidate.mate < 0) return -100000 + Math.abs(candidate.mate) * 10;
  return candidate.cp;
}

export class MistakeTracker {
  constructor() {
    this.reset();
  }

  reset() {
    this.adaptiveDisposition = { w: null, b: null };
    this.lastStep = { w: -1, b: -1 };
    this.blockedUntil = { w: -1, b: -1 };
    this.lastMistakeType = { w: 'none', b: 'none' };
  }

  canMakeMistake(color, ply = 0) {
    const step = Math.floor(Math.max(0, ply) / 2);
    if (step < this.lastStep[color]) {
      this.blockedUntil[color] = -1;
      this.lastMistakeType[color] = 'none';
    }
    this.lastStep[color] = step;
    return step >= this.blockedUntil[color];
  }

  recordMistake(color, ply = 0, cooldownMoves = 0, type = 'miss') {
    const step = Math.floor(Math.max(0, ply) / 2);
    this.lastStep[color] = step;
    this.blockedUntil[color] = step + 1 + Math.max(0, cooldownMoves);
    this.lastMistakeType[color] = type;
  }
}

/**
 * Picks an effective skill level (0, 5, 12, or 20) dynamically for Adaptive mode
 * based on game phase, board sharpness (checks/captures/mobility), and recent mistakes.
 */
export function resolveAdaptiveSkill(fen, { ply = 0, tracker = null, rng = Math.random } = {}) {
  const board = new Chess(fen);
  const color = board.turn();
  const legalMoves = board.moves({ verbose: true });
  const captures = legalMoves.filter(move => move.captured).length;
  const inCheck = board.isCheck();
  const sharpPosition = inCheck || captures >= 4 || legalMoves.length >= 34;
  const inCooldown = tracker ? !tracker.canMakeMistake(color, ply) : false;
  const army = board.board().flat().filter(Boolean);
  const weightsCp = {p:100,n:320,b:330,r:500,q:900,k:0};
  const materialLead = army.reduce((sum,piece)=>sum+weightsCp[piece.type]*(piece.color===color?1:-1),0);
  const officers = army.filter(piece=>!['p','k'].includes(piece.type));
  const endgame = officers.length<=6 || (!officers.some(piece=>piece.type==='q')&&officers.length<=8);

  // After a recent mistake, a human typically regains focus briefly; in sharp
  // tactical fights, mistakes fluctuate between Santai (0) and Menengah (5).
  let weights;
  if (inCooldown) {
    weights = [
      [0, 0.05],
      [5, 0.30],
      [12, 0.45],
      [20, 0.20],
    ];
  } else if (endgame || materialLead >= 150) {
    // Human adaptation includes concentrating during conversion, rather than
    // repeatedly returning to casual errors in an already favorable ending.
    weights = [[0,0.02],[5,0.13],[12,0.45],[20,0.40]];
  } else if (ply < 6) {
    weights = [
      [0, 0.15],
      [5, 0.35],
      [12, 0.35],
      [20, 0.15],
    ];
  } else if (sharpPosition) {
    weights = [
      [0, 0.35],
      [5, 0.38],
      [12, 0.20],
      [20, 0.07],
    ];
  } else {
    weights = [
      [0, 0.22],
      [5, 0.36],
      [12, 0.28],
      [20, 0.14],
    ];
  }

  const roll = rng();
  let cumulative = 0;
  for (const [skill, weight] of weights) {
    cumulative += weight;
    if (roll < cumulative) return skill;
  }
  return 5;
}

function evaluateCandidates(fen, rawCandidates = []) {
  const seen = new Set();
  const list = [];
  for (const candidate of rawCandidates) {
    try {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(candidate.move) || seen.has(candidate.move) || !Number.isFinite(candidate.cp)) continue;
      const board = new Chess(fen);
      const played = board.move({ from: candidate.move.slice(0, 2), to: candidate.move.slice(2, 4), promotion: candidate.move[4] || 'q' });
      seen.add(candidate.move);
      list.push({ ...candidate, board, played, value: scoreValue(candidate) });
    } catch {}
  }
  return list.sort((a, b) => b.value - a.value);
}

const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function aggressionScore(candidate, color, preferSacrifice = false) {
  const san = candidate.played?.san || '';
  const enemy = color === 'w' ? 'b' : 'w';
  let score = 0;
  if (san.includes('+') || san.includes('#')) score += 3;
  if (candidate.played?.captured) score += 2;
  if (['c', 'd', 'e', 'f'].includes(candidate.move[2])) score += 0.5;
  if (preferSacrifice && candidate.board?.isAttacked(candidate.played.to, enemy)) {
    const movedVal = PIECE_VAL[candidate.played.piece] || 0;
    const capVal = candidate.played.captured ? (PIECE_VAL[candidate.played.captured] || 0) : 0;
    if (movedVal - capVal >= 2) score += 4.5;
    else score += 1.5;
  }
  return score;
}

function computeLossCp(best, candidate, profile) {
  if (candidate.mate < 0 && !(best.mate < 0)) return null;
  if (best.mate == null && candidate.mate == null) return Math.max(0, best.cp - candidate.cp);
  if (best.mate > 0 && candidate.mate == null) {
    if (candidate.cp < 150) return null;
    return Math.max(profile.missRange[0], 120);
  }
  return null;
}

/**
 * Selects a move for the given skill level.
 * Levels 1-3 (Santai, Menengah, Menantang) introduce bounded human-like miss/bad
 * moves separated by per-side cooldowns; Level 4 (Maksimal) never injects errors
 * and preserves the engine's final move.
 */
export function sampleStyleCandidate(ranked, score, rng) {
  const first = ranked[0];
  if (!first || !rng || first.mate != null) return first;
  const topScore = score(first);
  const pool = ranked.slice(0, 3).filter(candidate => score(candidate) >= topScore - 1.5);
  if (pool.length < 2) return first;
  const weights = pool.map(candidate => Math.exp((score(candidate) - topScore) / 0.6));
  let roll = rng() * weights.reduce((total, weight) => total + weight, 0);
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll < 0) return pool[i];
  }
  return pool.at(-1);
}

export function chooseHumanMove(fen, result, { skill = 20, ply = 0, tracker = null, rng = Math.random, preferredMove = null, preferAggressive = false, isKnown = null, soundSacrifices = null } = {}) {
  const profile = getLevelProfile(skill);
  const baseline = preferredMove?.uci
    ? { ...preferredMove, loss: preferredMove.loss || 0, mistakeType: 'none' }
    : {
        uci: result.bestmove,
        cp: result.cp,
        mate: result.mate,
        depth: result.depth,
        loss: 0,
        mistakeType: 'none',
        reason: 'Pilihan Reckless dengan prioritas evaluasi posisi.',
      };

  if (profile.maxLossCp <= 0) return baseline;

  const board = new Chess(fen);
  const color = board.turn();
  const candidates = evaluateCandidates(fen, result.candidates);
  if (candidates.length < 2) return baseline;

  const best = candidates[0];
  if (best.mate > 0 && best.mate < profile.allowMateMissFrom) return baseline;

  const allowed = tracker ? tracker.canMakeMistake(color, ply) : true;

  // For Sacrifice level: never blunder on the very first opening moves (let Tal's opening book shine),
  // snipe real sound Brilliant sacrifices first (85%), and sharpen when trailing so it stays competitive.
  if (profile.preferSacrifice) {
    if (ply < 4) return baseline;
    const findSac = sacrificeFinder(fen);
    const brilliants = candidates.filter(c => {
      if (c.mate != null && c.mate < 0) return false;
      if (soundSacrifices) return soundSacrifices.has(c.move);
      const sac = findSac(c.move);
      return sac >= 2 && isBrilliant(sac, best.cp, c.cp);
    });
    if (brilliants.length && rng() < (profile.sacrificeRate ?? 0.85)) {
      const picked = brilliants[0];
      return {
        uci: picked.move,
        cp: picked.cp,
        mate: picked.mate,
        depth: picked.depth,
        loss: Math.max(0, best.cp - picked.cp),
        mistakeType: 'none',
        brilliant: true,
        reason: 'Pengorbanan Brilliant ala Mikhail Tal! Materi dikorbankan tetapi posisi tetap kuat.',
      };
    }
  }

  const trailingFocus = Boolean(profile.focusWhenBehind) && (best.mate < 0 || (best.mate == null && best.cp <= (profile.focusFromCp ?? -120)));

  // Helper: pick a natural human "ordinary" move (18-54 cp concession) so non-blunder
  // turns don't always play 100%-accurate top-1 engine lines.
  const pickOrdinaryMove = () => {
    if (!profile.ordinaryRate || trailingFocus || best.mate != null) return baseline;
    if (rng() >= profile.ordinaryRate) return baseline;
    const [oMin, oMax] = profile.ordinaryRange || [18, 54];
    const ordPool = [];
    for (const c of candidates) {
      if (c.move === best.move || c.move === baseline.uci || c.mate != null) continue;
      const lossCp = Math.max(0, best.cp - c.cp);
      if (lossCp >= oMin && lossCp <= oMax) ordPool.push({ ...c, lossCp });
    }
    if (!ordPool.length) return baseline;
    // Moves found in real games come first when the caller has game data.
    const known = isKnown ? ordPool.filter(c => isKnown(c.move)) : [];
    const choices = known.length ? known : ordPool;
    const picked = choices[Math.min(choices.length - 1, Math.floor(rng() * choices.length))];
    return {
      uci: picked.move,
      cp: picked.cp,
      mate: picked.mate,
      depth: picked.depth,
      loss: picked.lossCp,
      mistakeType: 'none',
      reason: 'Langkah manusiawi biasa yang tetap menjaga posisi aktif.',
    };
  };

  if (!allowed) return pickOrdinaryMove();

  const effBadRate = trailingFocus ? profile.badRate * 0.15 : profile.badRate;
  const effMissRate = trailingFocus ? profile.missRate * (profile.focusMissFactor ?? 0.25) : profile.missRate;

  const roll = rng();
  let target = 'none';
  if (roll < effBadRate) target = 'bad';
  else if (roll < effBadRate + effMissRate) target = 'miss';
  if (target === 'none') return pickOrdinaryMove();

  const bounded = [];
  for (const candidate of candidates) {
    if (candidate.move === best.move || candidate.move === baseline.uci) continue;
    const lossCp = computeLossCp(best, candidate, profile);
    if (lossCp == null || lossCp <= 0 || lossCp > profile.maxLossCp) continue;
    bounded.push({ ...candidate, lossCp });
  }
  if (!bounded.length) return baseline;

  let pool = [];
  let actualType = target;
  if (target === 'bad') {
    pool = bounded.filter(c => c.lossCp >= profile.badRange[0] && c.lossCp <= profile.badRange[1]);
    if (!pool.length) {
      pool = bounded.filter(c => c.lossCp >= profile.missRange[0] && c.lossCp <= profile.maxLossCp);
      actualType = 'miss';
    }
  } else {
    pool = bounded.filter(c => c.lossCp >= profile.missRange[0] && c.lossCp <= profile.missRange[1]);
    if (!pool.length) {
      pool = bounded.filter(c => c.lossCp >= Math.min(25, profile.missRange[0]) && c.lossCp <= profile.missRange[1]);
    }
  }
  if (!pool.length) return baseline;

  const wantSacrifice = Boolean(profile.preferSacrifice);
  if (preferAggressive || wantSacrifice) {
    pool.sort((a, b) => aggressionScore(b, color, wantSacrifice) - aggressionScore(a, color, wantSacrifice) || a.lossCp - b.lossCp);
    pool = pool.slice(0, Math.max(1, Math.ceil(pool.length / 2)));
  }

  const index = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
  const picked = pool[index];
  const cooldown = actualType === 'bad' ? profile.cooldownBad : profile.cooldownMiss;
  tracker?.recordMistake(color, ply, cooldown, actualType);

  return {
    uci: picked.move,
    cp: picked.cp,
    mate: picked.mate,
    depth: picked.depth,
    loss: picked.lossCp,
    mistakeType: actualType,
    reason: actualType === 'bad'
      ? (wantSacrifice
        ? 'Pengorbanan nekat yang terlalu berisiko (blunder tak terduga).'
        : preferAggressive
          ? 'Serangan balik terlalu nekat sehingga melepaskan sebagian posisi.'
          : 'Kesalahan manusiawi yang melepaskan sebagian posisi.')
      : (wantSacrifice
        ? 'Upaya pengorbanan spekulatif yang sedikit kurang akurat.'
        : preferAggressive
          ? 'Upaya bermain aktif/menyerang yang sedikit kurang akurat.'
          : 'Langkah manusiawi yang sedikit kurang akurat.'),
  };
}

/**
 * Picks the weakest / blunder move among Reckless-evaluated legal candidates.
 * Used for the top side when asymmetric sabotage mode is enabled in 2-player local play.
 */
export function chooseWorstMove(fen, result) {
  const candidates = evaluateCandidates(fen, result.candidates);
  if (!candidates.length) {
    return {
      uci: result.bestmove,
      cp: result.cp,
      mate: result.mate,
      depth: result.depth,
      loss: 0,
      mistakeType: 'bad',
      reason: 'Mengubah keseimbangan posisi untuk mencari jalur alternatif.',
    };
  }
  const best = candidates[0];
  const worst = candidates.at(-1);
  const loss = Math.max(0, best.cp - worst.cp);
  return {
    uci: worst.move,
    cp: worst.cp,
    mate: worst.mate,
    depth: worst.depth,
    loss,
    mistakeType: 'bad',
    reason: 'Mengubah keseimbangan posisi untuk mencari jalur alternatif.',
  };
}
