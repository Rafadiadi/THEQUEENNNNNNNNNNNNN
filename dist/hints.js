import { Chess } from './vendor/chess.js';
import { whiteScore } from './analysis.js';
import { chooseCounterattack } from './counterplay.js';
import { chooseNakamura, detectPhase } from './nakamura.js';
import { chooseTal } from './tal.js';
import { MistakeTracker, chooseHumanMove, chooseWorstMove, getLevelProfile, parseSkill, resolveAdaptiveSkill } from './humanize.js';
import { isWeakenedSide, weakSideSearch } from './side-policy.js';
import { adaptiveSearch, practicalCandidates } from './practical-play.js';
import { chooseAdaptiveMove } from './adaptive-choice.js';
import { choosePetrosian, petrosianHistory } from './petrosian.js';
import { gameCorpus, moveEvidence } from './game-corpus.js';
import { SacrificeJudge } from './sacrifice.js';
import { AccuracyPace, PACE, easeOff, findWin, keepsWin } from './pace.js';
import { WildBot, WildMemory, wildCorpus, wildSearch } from './wild-bot.js';

const mistakeNames = { miss: 'kurang akurat', bad: 'kesalahan', blunder: 'blunder' };

// Training only works if the player can tell a deliberate mistake from advice,
// so the explanation names it and shows the engine's move.
function wildReason(fen, pick, result) {
  if (pick.brilliant) return 'Tak terduga: pengorbanan brilliant! Bidak dikorbankan, tetapi posisi tetap baik menurut engine.';
  if (pick.rare) return 'Tak terduga: langkah anomali, jarang dimainkan orang tetapi hasilnya baik di data partai.';
  if (pick.mistakeType === 'none' && !pick.sacrifice) return 'Tak terduga: langkah wajar yang dipilih acak di antara pilihan yang layak.';
  const uci = result.bestmove;
  const best = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  if (pick.sacrifice) return `Tak terduga: pengorbanan spekulatif (rugi ${(pick.loss / 100).toFixed(1)} pion). Langkah engine: ${best.san}.`;
  return `Tak terduga: sengaja ${mistakeNames[pick.mistakeType]} (rugi ${(pick.loss / 100).toFixed(1)} pion). Langkah engine: ${best.san}.`;
}

function evidenceNote(corpus, uci) {
  const { games, played } = moveEvidence(corpus, uci);
  if (!played) return '';
  const share = played / games * 100;
  return ` Data partai: dimainkan ${played.toLocaleString('id-ID')} dari ${games.toLocaleString('id-ID')} kali di posisi ini (${share < 1 ? '<1' : Math.round(share)}%).`;
}

// A request belongs to one board position. Late results must never replace
// advice for a newer position, even when a new game has the same FEN.
export class LiveCoach {
  constructor(engine, onChange = () => {}, { rng = Math.random, tracker = new MistakeTracker(), corpus = gameCorpus, wildMemory = new WildMemory(), lineMemory = new WildMemory(), judge = new SacrificeJudge(engine) } = {}) {
    this.engine = engine;
    this.onChange = onChange;
    this.rng = rng;
    this.tracker = tracker;
    this.corpus = corpus;
    this.judge = judge;
    this.pace = new AccuracyPace();
    // Lines played in earlier games, so the Sacrifice advice does not repeat them.
    this.lineMemory = lineMemory;
    this.remembered = null;
    // One per color: in full control mode each side keeps its own mood.
    this.wild = { w: new WildBot({ rng, memory: wildMemory }), b: new WildBot({ rng, memory: wildMemory }) };
    this.requestId = 0;
    this.state = { status: 'idle' };
  }

  clear() {
    this.requestId++;
    this.state = { status: 'idle' };
  }

  resetTracker() {
    this.tracker.reset();
    this.wild.w.reset();
    this.wild.b.reset();
  }

  finishWild(color, outcome) {
    this.wild[color].finish(outcome);
  }

  async update(fen, { skill = 20, initialFen, moves = [], lastCapture = null, style = 'objective', orientation = 'w', favorBottom = false } = {}) {
    skill = parseSkill(skill, 20);
    if (!['counterattack', 'nakamura', 'petrosian', 'tal', 'sabotage-top'].includes(style)) style = 'objective';
    const board = new Chess(fen);
    const turn = board.turn();
    const sabotage = isWeakenedSide(turn, orientation, { favorBottom, style });
    const isDynamicStyle = style === 'counterattack' || style === 'nakamura' || style === 'tal' || style === 'sabotage-top';
    const wild = skill === 'wild' && !sabotage;
    const hasPlayerStyle = style === 'nakamura' || style === 'petrosian' || style === 'tal';
    const contextKey = JSON.stringify([initialFen || fen, moves, orientation, favorBottom, lastCapture]);
    if (this.state.fen === fen && this.state.skill === skill && this.state.style === style && this.state.contextKey === contextKey && ['loading', 'ready'].includes(this.state.status)) return;
    const effectiveSkill = (skill === 'adaptive'
        ? resolveAdaptiveSkill(fen, { ply: moves.length, tracker: this.tracker, rng: this.rng })
        : skill);
    const profile = getLevelProfile(effectiveSkill);
    const engineSkill = typeof effectiveSkill === 'number' ? effectiveSkill : (profile.engineSkill ?? 5);
    this.clear();
    const requestId = this.requestId;
    this.state = { status: 'loading', fen, skill, effectiveSkill, style, contextKey, orientation, favorBottom, weakened:sabotage };
    this.onChange();
    try {
      const multiPV = sabotage
        ? 40
        : (effectiveSkill === 20
          ? (isDynamicStyle ? 5 : 1)
          : Math.max(isDynamicStyle ? 5 : 1, profile.multiPV));
      const searchOpts = sabotage
        ? { ...weakSideSearch(profile), initialFen, moves: [...moves] }
        : { ...(wild?wildSearch(fen):skill==='adaptive'?adaptiveSearch(profile,multiPV,{fen}):{skill:engineSkill,time:profile.time,depth:profile.depth,multiPV}), initialFen, moves: [...moves] };
      const [result, corpus, historicalMoves] = await Promise.all([
        this.engine.search(fen, searchOpts),
        wild || (skill === 'sacrifice' && !sabotage) ? wildCorpus(this.corpus, fen) : skill === 'adaptive' && !sabotage && style !== 'petrosian' ? this.corpus.lookup(fen) : null,
        style === 'petrosian' && !sabotage && !wild && effectiveSkill !== 20 ? petrosianHistory(board) : [],
      ]);
      if (requestId !== this.requestId) return;
      let selected;
      if (sabotage) {
        selected = chooseWorstMove(fen, result);
      } else if (wild) {
        selected = this.wild[turn].choose(fen, result, practicalCandidates(fen, result, { initialFen, moves, maxConcession: 60, playForWin: true }), { moves, corpus });
        selected.reason = wildReason(fen, selected, result);
      } else {
        const practical = skill === 'adaptive' ? practicalCandidates(fen,result,{initialFen,moves,maxConcession:effectiveSkill===20?0:60,playForWin:true}) : result;
        const profileOptions = { skill: effectiveSkill, ply: moves.length, rng: skill === 'adaptive' ? this.rng : undefined };
        if (skill === 'sacrifice') {
          // The wide first search is shallow, so every sacrifice it leaves in
          // reach gets a deeper look. Sound ones are always advised.
          const win = await findWin(this.engine, fen, { initialFen, moves });
          if (requestId !== this.requestId) return;
          const { sound, refuted } = await this.judge.review(fen, practical, { initialFen, moves });
          if (requestId !== this.requestId) return;
          const played = moves.slice(0, -1).join(' ');
          if (played && moves.length <= 40 && this.remembered !== played) { this.remembered = played; this.lineMemory.remember(played); }
          const used = uci => this.lineMemory.played.get([...moves, uci].join(' ')) || 0;
          // Behind, the choice narrows to moves about as good as the best one.
          const variety = { rng: this.rng, used, ...(practical.cp > -90 ? { budget: 90, spread: 2 } : { budget: 25, spread: 1 }) };
          const options = { ...practical, candidates: practical.candidates?.filter(candidate => candidate.move === practical.bestmove || !refuted.has(candidate.move)) };
          selected = chooseHumanMove(fen, options, {
            skill: 'sacrifice-coach', ply: moves.length, tracker: this.tracker, rng: this.rng,
            preferredMove: chooseTal(fen, options, { skill: 'sacrifice', ply: moves.length, corpus, variety }), preferAggressive: true,
            isKnown: uci => { const { played, rare } = moveEvidence(corpus, uci); return played > 0 || rare; },
            soundSacrifices: sound,
          });
          this.pace.record(moves, practical);
          if (!selected.brilliant && !win?.mate) selected = easeOff(fen, practical, this.pace.average(moves), { rng: this.rng, used, keep: win?.keep, target: PACE[this.engine.name] ?? PACE.target }) || selected;
          if (win && !await keepsWin(this.engine, fen, selected.uci, win, { initialFen, moves })) {
            selected = { ...win, loss: 0, mistakeType: 'none', reason: win.mate ? `Posisi menang: skakmat paksa dalam ${win.mate} langkah.` : 'Posisi menang: langkah terkuat untuk menjaga kemenangan.' };
          }
          if (requestId !== this.requestId) return;
          selected.reason += evidenceNote(corpus, selected.uci);
        } else if (style === 'tal') {
          const talPick = chooseTal(fen, practical, { skill: effectiveSkill, ply: moves.length });
          selected = effectiveSkill === 20
            ? { ...talPick, mistakeType: 'none' }
            : chooseHumanMove(fen, practical, {
              ...profileOptions, tracker: this.tracker, rng: this.rng,
              preferredMove: talPick, preferAggressive: true,
            });
        } else if (style === 'nakamura') {
          selected = chooseNakamura(fen, practical, { ...profileOptions, corpus });
        } else if (style === 'petrosian') {
          selected = choosePetrosian(fen, practical, { ...profileOptions, history: historicalMoves });
          if (skill === 'adaptive' && effectiveSkill !== 20 &&
              practical.mate == null && !practical.candidates?.some(candidate => candidate.mate > 0)) {
            selected = chooseHumanMove(fen, practical, {
              ...profileOptions, tracker: this.tracker, preferredMove: selected,
            });
          }
        } else {
          const preferredMove = isDynamicStyle ? chooseCounterattack(fen, practical, { skill: effectiveSkill }) : null;
          const choose = skill === 'adaptive' ? chooseAdaptiveMove : chooseHumanMove;
          selected = choose(fen, practical, {
            ...profileOptions, tracker: this.tracker, rng: this.rng, preferredMove,
            preferAggressive: isDynamicStyle, moves, lastCapture, style, corpus,
          });
        }
        if(practical.practical?.avoidedRepetition&&practical.candidates.some(candidate=>candidate.move===selected.uci))selected.reason+=' Memilih kelanjutan aktif untuk menghindari pengulangan yang tidak perlu.';
        if(practical.practical?.resetMoveClock)selected.reason+=' Langkah pion atau tangkapan ini menjaga peluang menang menjelang batas 50 langkah.';
      }
      const uci = selected.uci || '';
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw new Error('Engine belum menemukan langkah.');
      const phase = hasPlayerStyle && !sabotage && !wild ? detectPhase(board, moves.length) : null;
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
        corpus:corpus?{status:corpus.status,totals:corpus.totals,reason:corpus.reason}:null,
      };
    } catch (error) {
      if (requestId !== this.requestId) return;
      this.state = { status: 'error', fen, skill, style, contextKey, message: error.message };
    }
    this.onChange();
  }
}
