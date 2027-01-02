import { Chess } from './vendor/chess.js';
import { whiteScore } from './analysis.js';
import { chooseCounterattack } from './counterplay.js';
import { chooseNakamura, detectPhase, nakamuraHistory } from './nakamura.js';
import { chooseTal, talHistory } from './tal.js';
import { MistakeTracker, chooseHumanMove, chooseWorstMove, getLevelProfile, parseSkill } from './humanize.js';
import { isWeakenedSide, weakSideSearch } from './side-policy.js';
import { practicalCandidates } from './practical-play.js';
import { chooseAdaptiveMove } from './adaptive-choice.js';
import { choosePetrosian, petrosianHistory } from './petrosian.js';
import { gameCorpus, moveEvidence } from './game-corpus.js';
import { SacrificeJudge } from './sacrifice.js';
import { AccuracyPace, PACE, adaptiveFloor, adaptiveTarget, easeOff, findWin, isSafe, keepsWin, lookDeeper, looseness, rivalAccuracy, winIn } from './pace.js';
import { Experience } from './experience.js';
import { FRESH_PLIES, LineMemory, freshMove, rareCorpus } from './line-memory.js';

function evidenceNote(corpus, uci) {
  const { games, played } = moveEvidence(corpus, uci);
  if (!played) return '';
  const share = played / games * 100;
  return ` Data partai: dimainkan ${played.toLocaleString('id-ID')} dari ${games.toLocaleString('id-ID')} kali di posisi ini (${share < 1 ? '<1' : Math.round(share)}%).`;
}

// The Adaptive level picks its strong moves with the budgets of Menantang; how
// often it plays weaker ones is decided by the pace, not by a drawn level.
const ADAPTIVE_BASE = 12;

// Even its weaker moves should look like the player: Petrosian's stay quiet,
// and a move the player really made in this position comes first.
function slipTaste(style, history) {
  const played = new Set(history.map(([move]) => move));
  return move => (played.has(move.lan) ? 4 : 1) * (move.piece === 'k' && !move.san.startsWith('O-O') ? 0.1 : 1) * (style === 'petrosian'
    ? 1 + (move.captured || move.san.includes('+') ? 0 : 1)
    : 1 + (move.captured ? 0.6 : 0) + (move.san.includes('+') ? 0.8 : 0) + ('cdef'.includes(move.to[0]) ? 0.3 : 0));
}

// A request belongs to one board position. Late results must never replace
// advice for a newer position, even when a new game has the same FEN.
export class LiveCoach {
  constructor(engine, onChange = () => {}, { rng = Math.random, tracker = new MistakeTracker(), corpus = gameCorpus, lineMemory = new LineMemory(), experience = new Experience(), judge = new SacrificeJudge(engine) } = {}) {
    this.engine = engine;
    this.onChange = onChange;
    this.rng = rng;
    this.tracker = tracker;
    this.corpus = corpus;
    this.judge = judge;
    this.pace = new AccuracyPace();
    // Lines played in earlier games, so the Sacrifice advice does not repeat them.
    this.lineMemory = lineMemory;
    // What earlier games taught: moves that failed and phases that need care.
    this.experience = experience;
    this.remembered = null;
    this.requestId = 0;
    this.state = { status: 'idle' };
  }

  clear() {
    this.requestId++;
    this.state = { status: 'idle' };
  }

  // Notes the line on the board once and says how often a move followed it.
  usedLines(moves) {
    const played = moves.slice(0, -1).join(' ');
    if (played && moves.length <= 40 && this.remembered !== played) { this.remembered = played; this.lineMemory.remember(played); }
    return uci => this.lineMemory.played.get([...moves, uci].join(' ')) || 0;
  }

  resetTracker() {
    this.engine.forget?.();
    this.tracker.reset();
  }

  async update(fen, { skill = 20, initialFen, moves = [], lastCapture = null, style = 'objective', orientation = 'w', favorBottom = false } = {}) {
    skill = parseSkill(skill, 20);
    if (!['counterattack', 'nakamura', 'petrosian', 'tal', 'sabotage-top'].includes(style)) style = 'objective';
    const board = new Chess(fen);
    const turn = board.turn();
    const sabotage = isWeakenedSide(turn, orientation, { favorBottom, style });
    const isDynamicStyle = style === 'counterattack' || style === 'nakamura' || style === 'tal' || style === 'sabotage-top';
    const hasPlayerStyle = style === 'nakamura' || style === 'petrosian' || style === 'tal';
    const contextKey = JSON.stringify([initialFen || fen, moves, orientation, favorBottom, lastCapture]);
    if (this.state.fen === fen && this.state.skill === skill && this.state.style === style && this.state.contextKey === contextKey && ['loading', 'ready'].includes(this.state.status)) return;
    const adaptive = skill === 'adaptive' && !sabotage;
    const effectiveSkill = skill === 'adaptive' ? ADAPTIVE_BASE : skill;
    const profile = getLevelProfile(effectiveSkill);
    const engineSkill = typeof effectiveSkill === 'number' ? effectiveSkill : (profile.engineSkill ?? 5);
    this.clear();
    const requestId = this.requestId;
    // With the automatic choice every turn may get another engine.
    const engine = this.engine.turn?.({ fen, moves, full: effectiveSkill === 20, rival: rivalAccuracy(this.pace, moves), rng: this.rng }) ?? this.engine;
    const paceBase = PACE[engine.scale ?? engine.name] ?? PACE.target;
    this.state = { status: 'loading', fen, skill, effectiveSkill, style, contextKey, orientation, favorBottom, weakened:sabotage };
    this.onChange();
    try {
      const heaven = skill === 'heaven' && !sabotage;
      const multiPV = sabotage
        ? 40
        : (effectiveSkill === 20
          ? (isDynamicStyle ? 5 : 1)
          : Math.max(isDynamicStyle ? 5 : 1, profile.multiPV));
      const searchOpts = sabotage
        ? { ...weakSideSearch(profile), initialFen, moves: [...moves] }
        : { ...(adaptive ? { skill: 20, time: 900, depth: 16, multiPV: 40 } : { skill: engineSkill, time: profile.time, depth: profile.depth, multiPV }), initialFen, moves: [...moves] };
      const [searched, corpus, rawHistoricalMoves] = await Promise.all([
        heaven ? this.engine.council(fen, { initialFen, moves }) : engine.search(fen, searchOpts),
        skill === 'sacrifice' && !sabotage
          ? rareCorpus(this.corpus, fen)
          : !sabotage && ((skill === 'adaptive' && style !== 'petrosian') || (style === 'nakamura' && effectiveSkill !== 20))
            ? this.corpus.lookup(fen)
            : null,
        sabotage ? [] : style === 'petrosian' && effectiveSkill !== 20 ? petrosianHistory(board) : style === 'tal' || skill === 'sacrifice' ? talHistory(fen) : style === 'nakamura' && effectiveSkill !== 20 ? nakamuraHistory(fen) : [],
      ]);
      // Merge sharded 73k-game Nakamura corpus counts into historicalMoves so
      // both chooseNakamura and Adaptive slipTaste see the full archive.
      let historicalMoves = rawHistoricalMoves;
      if (style === 'nakamura' && effectiveSkill !== 20 && corpus?.status === 'ready' && corpus.totals?.[0] > 0) {
        const merged = new Map(rawHistoricalMoves);
        for (const row of corpus.entries) {
          if (row[1] > 0) merged.set(row[0], Math.max(merged.get(row[0]) || 0, row[1]));
        }
        historicalMoves = [...merged.entries()].sort((a, b) => b[1] - a[1]);
      }
      if (requestId !== this.requestId) return;
      // Heaven and the weakened side ignore experience: one is never wrong on
      // purpose, the other always is.
      const result = sabotage || heaven || effectiveSkill === 20 ? searched : this.experience.recall(fen, searched);
      const focus = this.experience.focus(detectPhase(board, moves.length), turn);
      // Undoing a move keeps the searches, so the opponent's level is not lost.
      const deep = adaptive ? await lookDeeper(engine, fen, { initialFen, moves }) : null, win = winIn(deep);
      if (requestId !== this.requestId) return;
      let adapted = null;
      let selected;
      if (sabotage) {
        selected = chooseWorstMove(fen, result);
      } else if (heaven) {
        selected = result;
      } else {
        const practical = skill === 'adaptive' ? practicalCandidates(fen,result,{initialFen,moves,maxConcession:60,playForWin:true}) : result;
        const profileOptions = { skill: effectiveSkill, ply: moves.length, rng: skill === 'adaptive' ? this.rng : undefined };
        if (skill === 'sacrifice') {
          // The wide first search is shallow, so every sacrifice it leaves in
          // reach gets a deeper look. Sound ones are always advised.
          const win = await findWin(engine, fen, { initialFen, moves });
          if (requestId !== this.requestId) return;
          const { sound, refuted } = await this.judge.review(fen, practical, { initialFen, moves, engine });
          if (requestId !== this.requestId) return;
          const used = this.usedLines(moves);
          // Behind, the choice narrows to moves about as good as the best one.
          const variety = { rng: this.rng, used, ...(practical.cp > -90 ? { budget: 90, spread: 2 } : { budget: 25, spread: 1 }) };
          const options = { ...practical, candidates: practical.candidates?.filter(candidate => candidate.move === practical.bestmove || !refuted.has(candidate.move)) };
          selected = chooseHumanMove(fen, options, {
            skill: 'sacrifice-coach', ply: moves.length, tracker: this.tracker, rng: this.rng,
            preferredMove: chooseTal(fen, options, { skill: 'sacrifice', ply: moves.length, corpus, variety, history: historicalMoves }), preferAggressive: true,
            isKnown: uci => { const { played, rare } = moveEvidence(corpus, uci); return played > 0 || rare; },
            soundSacrifices: sound,
          });
          this.pace.record(moves, practical, paceBase);
          if (!selected.brilliant && !win?.mate) selected = easeOff(fen, practical, this.pace.average(moves, paceBase), { rng: this.rng, used, keep: win?.keep, target: paceBase + focus.shift, weakest: focus.weakest, floor: focus.floor }) || selected;
          if (win && !await keepsWin(engine, fen, selected.uci, win, { initialFen, moves })) {
            selected = { ...win, loss: 0, mistakeType: 'none', reason: win.mate ? `Posisi menang: skakmat paksa dalam ${win.mate} langkah.` : 'Posisi menang: langkah terkuat untuk menjaga kemenangan.' };
          }
          if (requestId !== this.requestId) return;
          selected.reason += evidenceNote(corpus, selected.uci);
        } else if (style === 'tal') {
          const talPick = chooseTal(fen, practical, { skill: effectiveSkill, ply: moves.length, history: historicalMoves, corpus: adaptive ? corpus : null });
          selected = adaptive || effectiveSkill === 20
            ? { ...talPick, mistakeType: 'none' }
            : chooseHumanMove(fen, practical, {
              ...profileOptions, tracker: this.tracker, rng: this.rng,
              preferredMove: talPick, preferAggressive: true,
            });
        } else if (style === 'nakamura') {
          selected = chooseNakamura(fen, practical, { ...profileOptions, corpus, history: historicalMoves });
        } else if (style === 'petrosian') {
          selected = choosePetrosian(fen, practical, { ...profileOptions, history: historicalMoves });
        } else {
          const preferredMove = isDynamicStyle ? chooseCounterattack(fen, practical, { skill: effectiveSkill }) : null;
          const choose = skill === 'adaptive' ? chooseAdaptiveMove : chooseHumanMove;
          selected = choose(fen, practical, {
            ...profileOptions, tracker: this.tracker, rng: this.rng, preferredMove,
            preferAggressive: isDynamicStyle, moves, lastCapture, style, corpus,
          });
        }
        if (adaptive) {
          const used = this.usedLines(moves);
          const fresh = !win && moves.length < FRESH_PLIES ? freshMove(practical, selected.uci, used, this.rng) : null;
          if (fresh) selected = { uci: fresh.move, cp: fresh.cp, mate: null, depth: fresh.depth, loss: 0, mistakeType: 'none', reason: 'Variasi: hampir sama kuat dengan langkah terbaik, supaya partai tidak berulang.' };
          const rival = rivalAccuracy(this.pace, moves);
          this.pace.record(moves, result, paceBase);
          const target = adaptiveTarget(paceBase, rival, { cp: practical.cp, ply: moves.length }) + focus.shift;
          if (rival.count >= 3) adapted = { rival: Math.round(rival.mean), mood: target > paceBase + 1 ? 'up' : target < paceBase - 1 ? 'down' : 'even' };
          const natural = selected, loose = looseness(rival), keep = Math.round(300 - 180 * loose);
          if (!win?.mate) selected = easeOff(fen, practical, this.pace.average(moves, paceBase), { rng: this.rng, used, keep: win ? keep : undefined, target, weakest: focus.weakest, floor: focus.floor - 37 + adaptiveFloor(moves.length), gentle: true, taste: slipTaste(style, historicalMoves) }) || selected;
          if (win && !await keepsWin(engine, fen, selected.uci, win.mate ? win : { ...win, keep }, { initialFen, moves })) {
            selected = { ...win, loss: 0, mistakeType: 'none', reason: win.mate ? `Posisi menang: skakmat paksa dalam ${win.mate} langkah.` : 'Posisi menang: langkah terkuat untuk menjaga kemenangan.' };
          }
          // A level game is not thrown away: the move is looked at once more, then
          // the one before easing off, and if both cost too much the best is advised.
          if (deep && !win) {
            const context = { initialFen, moves, care: focus.care, loose };
            if (!await isSafe(engine, fen, selected.uci, deep, context)) {
              const refused = selected.uci, top = Math.max(...(practical.candidates || []).map(candidate => candidate.cp));
              const milder = (practical.candidates || []).filter(candidate => candidate.mate == null && candidate.move !== refused && candidate.move !== deep.bestmove && top - candidate.cp >= 25 && top - candidate.cp < (selected.loss || 0))
                .sort((a, b) => a.cp - b.cp).slice(0, 2);
              let other = null;
              for (const candidate of milder) if (!other && await isSafe(engine, fen, candidate.move, deep, context)) other = { uci: candidate.move, cp: candidate.cp, mate: null, depth: candidate.depth, loss: top - candidate.cp, mistakeType: 'miss', reason: `Sengaja tidak sempurna (rugi ${((top - candidate.cp) / 100).toFixed(1).replace('.', ',')} pion).` };
              if (requestId !== this.requestId) return;
              selected = other || (natural.uci !== refused && await isSafe(engine, fen, natural.uci, deep, context) ? natural
                : { uci: deep.bestmove, cp: deep.cp, mate: deep.mate, depth: deep.depth, loss: 0, mistakeType: 'none', reason: 'Langkah terkuat: pilihan yang lebih longgar terlalu merugikan di sini.' });
            }
          }
          if (requestId !== this.requestId) return;
          if (adapted) selected.reason += ` Lawan bermain sekitar ${adapted.rival}% akurat, ${{ up: 'jadi saran diperkuat', down: 'jadi saran dilonggarkan', even: 'jadi saran tetap seimbang' }[adapted.mood]}.`;
        }
        if (result.learned) selected.reason += ' Langkah yang dulu gagal di posisi ini dihindari.';
        else if ((adaptive || skill === 'sacrifice') && focus.care >= 1) selected.reason += ' Lebih hati-hati di fase ini karena partai sebelumnya.';
        if(practical.practical?.avoidedRepetition&&practical.candidates.some(candidate=>candidate.move===selected.uci))selected.reason+=' Memilih kelanjutan aktif untuk menghindari pengulangan yang tidak perlu.';
        if(practical.practical?.resetMoveClock)selected.reason+=' Langkah pion atau tangkapan ini menjaga peluang menang menjelang batas 50 langkah.';
      }
      const uci = selected.uci || '';
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error('Engine belum menemukan langkah.');
      const phase = hasPlayerStyle && !sabotage && !heaven ? detectPhase(board, moves.length) : null;
      const move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || 'q' });
      this.state = {
        status: 'ready',
        fen,
        skill,
        effectiveSkill,
        style,
        contextKey,
        move,
        white: whiteScore(selected, turn),
        depth: selected.depth,
        reason: selected.reason,
        loss: selected.loss || 0,
        mistakeType: selected.mistakeType || 'none',
        brilliant: Boolean(selected.brilliant),
        phase,
        orientation,
        favorBottom,
        weakened:sabotage,
        adapted,
        engine: engine.name,
        council: selected.council,
        corpus:corpus?{status:corpus.status,totals:corpus.totals,reason:corpus.reason}:null,
      };
    } catch (error) {
      if (requestId !== this.requestId) return;
      this.state = { status: 'error', fen, skill, style, contextKey, message: error.message };
    }
    this.onChange();
  }
}
