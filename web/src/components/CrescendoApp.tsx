'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move, type Square } from 'chess.js';
import { ChessClock, formatClock, normalizeTimeControl } from '@/lib/clock';
import {
  loadCoreModules,
  type CoreBoard3d,
  type CoreCoachState,
  type CoreExperience,
  type CoreLiveCoach,
  type CoreModules,
  type CorePlayEngine,
  type CoreSettings,
} from '@/lib/core-bridge';
import { SoundEngine } from '@/lib/sound';
import { fetchCloudGames, restoreAuthSession, signOutAll, syncGameToCloud } from '@/lib/supabase';
import {
  LEVELS,
  PIECE_NAMES,
  type AppView,
  type AuthSession,
  type BoardViewMode,
  type ClockSnapshot,
  type Color,
  type EngineId,
  type GameLaunchConfig,
  type HintStyle,
  type PlayMode,
  type RecentGameItem,
  type SkillLevel,
  type TimeControl,
} from '@/lib/types';
import { AuthScreen } from './AuthScreen';
import {
  AboutModal,
  HelpModal,
  HistoryModal,
  ImportModal,
  Modal,
  NewGameModal,
  PromotionModal,
  SettingsModal,
} from './Dialogs';
import { HomeLobby } from './HomeLobby';
import { MusicPlayer } from './MusicPlayer';

interface EvaluationPoint {
  white: number;
  depth: number;
  bestmove: string | null;
}

interface ReviewDetail {
  accuracy: number;
  loss: number;
  color: Color;
  san: string;
  bestmove: string | null;
  brilliant: boolean;
}

interface AnalysisReport {
  historyAware: true;
  evaluations: EvaluationPoint[];
  details: ReviewDetail[];
}

interface SavedSession {
  record: { id: string; date: string; loaded: number; turns: unknown[]; file?: string };
  pgn: string;
  fen: string;
  human: Color;
  playMode: PlayMode;
  ended: boolean;
  analysis: AnalysisReport | null;
  customInitial: boolean;
  clock?: ClockSnapshot;
  flaggedWinner?: Color | null;
}

interface TauriGlobal {
  core?: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
}

const FALLBACK_ENGINES = {
  auto: { label: 'Otomatis', about: 'Berganti engine tiap langkah mengikuti lawan · unduhan 244 MB', mb: 244 },
  reckless: { label: 'Reckless', note: '0.10 dev', mb: 64 },
  stockfish: { label: 'Stockfish', note: '19', mb: 99 },
  plentychess: { label: 'PlentyChess', note: '8.0.0', mb: 45 },
  obsidian: { label: 'Obsidian', note: '16', mb: 29 },
  lc0: { label: 'Leela (Lc0)', note: '0.32.1, intuisi Leela + taktik Reckless', mb: 36 },
};

function getTauriInvoke() {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__?.core?.invoke;
}

function freshRecord(loaded = 0, id: string | null = null): { id: string; date: string; loaded: number; turns: unknown[]; file?: string } {
  return { id: id ?? `g${Date.now().toString(36)}`, date: new Date().toISOString(), loaded, turns: [] };
}

function moveKey(move: Move, index: number) {
  return `${index} ${move.before} ${move.san}`;
}

function colorName(c: Color) {
  return c === 'w' ? 'Putih' : 'Hitam';
}

export function CrescendoApp() {
  const [view, setView] = useState<AppView>('auth');
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [cloudGames, setCloudGames] = useState<RecentGameItem[]>([]);
  const [syncNote, setSyncNote] = useState('');

  // Core runtime modules loaded asynchronously from /core/*.js
  const coreRef = useRef<CoreModules | null>(null);
  const engineRef = useRef<CorePlayEngine | null>(null);
  const coachRef = useRef<CoreLiveCoach | null>(null);
  const experienceRef = useRef<CoreExperience | null>(null);
  const settingsRef = useRef<CoreSettings | null>(null);
  const judgeRef = useRef<{ confirm: (fen: string, uci: string, ctx: Record<string, unknown>) => Promise<boolean> } | null>(null);
  const botTrackerRef = useRef<{ reset(): void } | null>(null);
  const board3dRef = useRef<CoreBoard3d | null>(null);
  const boardSurfaceRef = useRef<HTMLDivElement | null>(null);
  const boardGridRef = useRef<HTMLDivElement | null>(null);
  const movesBodyRef = useRef<HTMLDivElement | null>(null);

  const gameRef = useRef<Chess>(new Chess());
  const recordRef = useRef(freshRecord());
  const gameTokenRef = useRef(0);
  const engineTokenRef = useRef(0);
  const sidePolicyRevRef = useRef(0);
  const brilliantSetRef = useRef<Set<string>>(new Set());
  const lastLowTickSecRef = useRef<Record<Color, number>>({ w: -1, b: -1 });
  const clockRef = useRef<ChessClock | null>(null);
  const soundRef = useRef<SoundEngine | null>(null);
  const dragRef = useRef<{
    from: Square;
    src: string;
    size: number;
    startX: number;
    startY: number;
    pointerId?: number;
    active: boolean;
    ghost: HTMLImageElement | null;
  } | null>(null);
  const suppressClickRef = useRef(false);

  // Reactive UI state
  const [coreReady, setCoreReady] = useState(false);
  const [engineId, setEngineId] = useState<EngineId>('reckless');
  const [engineReady, setEngineReady] = useState(false);
  const [engineStatus, setEngineStatus] = useState('Menyiapkan engine…');
  const [boardView, setBoardView] = useState<BoardViewMode>('2d');
  const [playMode, setPlayMode] = useState<PlayMode>('bot');
  const [human, setHuman] = useState<Color>('w');
  const [orientation, setOrientation] = useState<Color>('w');
  const [botSkill, setBotSkill] = useState<SkillLevel>(20);
  const [hintSkill, setHintSkill] = useState<SkillLevel>(20);
  const [hintStyle, setHintStyle] = useState<HintStyle>('counterattack');
  const [hintsEnabled, setHintsEnabled] = useState(true);
  const [favorBottom, setFavorBottom] = useState(false);
  const [selected, setSelected] = useState<Square | null>(null);
  const [position, setPosition] = useState(0);
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false);
  const [flaggedWinner, setFlaggedWinner] = useState<Color | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [analysisStatus, setAnalysisStatus] = useState('');
  const [analysis, setAnalysis] = useState<AnalysisReport | null>(null);
  const [evaluations, setEvaluations] = useState<EvaluationPoint[]>([]);
  const [activeTab, setActiveTab] = useState<'game' | 'review'>('game');
  const [notice, setNotice] = useState('');
  const [coachState, setCoachState] = useState<CoreCoachState>({ status: 'idle' });
  const [clockSnap, setClockSnap] = useState<ClockSnapshot>({
    control: normalizeTimeControl({ mode: 'none' }),
    remaining: { w: 0, b: 0 },
    active: null,
    running: false,
    flagged: null,
  });
  const [brilliantBanner, setBrilliantBanner] = useState<{ who: string; san: string; atTop: boolean } | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: Square; to: Square } | null>(null);
  const [modal, setModal] = useState<'settings' | 'new' | 'import' | 'history' | 'help' | 'about' | 'end' | null>(null);
  const [musicOpen, setMusicOpen] = useState(false);
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [updateStatus, setUpdateStatus] = useState('Versi 2.0.6 terpasang.');
  const [tickRender, setTickRender] = useState(0);

  // Refs mirroring latest React state for async callbacks
  const stateRef = useRef({
    view, playMode, human, orientation, botSkill, hintSkill, hintStyle,
    hintsEnabled, favorBottom, busy, ended, analyzing, position, engineReady, session, flaggedWinner,
  });
  stateRef.current = {
    view, playMode, human, orientation, botSkill, hintSkill, hintStyle,
    hintsEnabled, favorBottom, busy, ended, analyzing, position, engineReady, session, flaggedWinner,
  };
  const analysisRef = useRef<AnalysisReport | null>(analysis);
  analysisRef.current = analysis;
  const finishAutomaticRef = useRef<(flagWinner?: Color | null) => void>(() => {});
  const onSquareRef = useRef<(sq: Square) => void>(() => {});
  const startDragRef = useRef<(sq: Square, el: HTMLElement, ev: { button?: number; clientX: number; clientY: number; pointerId?: number }) => void>(() => {});
  const engineStartedRef = useRef(false);

  const forceRefresh = useCallback(() => setTickRender(n => n + 1), []);
  const enginesMap = coreRef.current?.ENGINES ?? FALLBACK_ENGINES;
  const engineLabel = enginesMap[engineId]?.label ?? 'Reckless';

  const getHistory = () => gameRef.current.history({ verbose: true });
  const getInitialFen = () => getHistory()[0]?.before || gameRef.current.fen();
  const fenAt = (idx: number) => {
    const h = getHistory();
    return idx === 0 ? getInitialFen() : h[idx - 1]?.after || gameRef.current.fen();
  };
  const positionContext = (idx = getHistory().length) => {
    const played = getHistory();
    return {
      initialFen: played[0]?.before || gameRef.current.fen(),
      moves: played.slice(0, idx).map(m => m.from + m.to + (m.promotion || '')),
      lastCapture: played[idx - 1]?.captured || null,
    };
  };

  const controlsTurn = () => stateRef.current.playMode === 'manual' || gameRef.current.turn() === stateRef.current.human;
  const learnerColor = (): Color => (stateRef.current.playMode === 'manual' ? stateRef.current.orientation : stateRef.current.human);

  const persistSession = useCallback((nextEnded = stateRef.current.ended, nextAnalysis: AnalysisReport | null = analysisRef.current, nextFlaggedWinner = stateRef.current.flaggedWinner) => {
    try {
      const payload: SavedSession = {
        record: recordRef.current,
        pgn: gameRef.current.pgn(),
        fen: gameRef.current.fen(),
        human: stateRef.current.human,
        playMode: stateRef.current.playMode,
        ended: nextEnded,
        analysis: nextAnalysis,
        customInitial: false,
        clock: clockRef.current?.snapshot(),
        flaggedWinner: nextFlaggedWinner,
      };
      window.localStorage.setItem('pion-session-v1', JSON.stringify(payload));
    } catch {}
  }, []);

  const archiveAndSyncGame = useCallback((finalAnalysis: AnalysisReport | null = null, overrideResult?: string) => {
    const core = coreRef.current;
    const exp = experienceRef.current;
    const cfg = settingsRef.current;
    const played = getHistory();
    if (!core || played.length < 4) return;
    const color = learnerColor();
    const res = overrideResult || (stateRef.current.flaggedWinner ? (stateRef.current.flaggedWinner === 'w' ? '1-0' : '0-1') : core.resultOf(gameRef.current));
    const botLabel = `${engineLabel} (${LEVELS[String(stateRef.current.botSkill)]?.[0] || 'Maksimal'})`;
    const names = stateRef.current.playMode === 'manual'
      ? { white: 'Pemain Putih', black: 'Pemain Hitam' }
      : stateRef.current.human === 'w'
        ? { white: stateRef.current.session?.user.username || 'Kamu', black: botLabel }
        : { white: botLabel, black: stateRef.current.session?.user.username || 'Kamu' };
    const pgn = core.buildPgn(gameRef.current, {
      ...names,
      date: new Date(recordRef.current.date),
      analysis: finalAnalysis,
      setup: `Waktu ${clockRef.current?.control.label || 'Tanpa waktu'}, engine ${engineLabel}, bawah ${colorName(stateRef.current.orientation)}`,
    });

    const invoke = getTauriInvoke();
    if (invoke && cfg?.savePgn && played.length > recordRef.current.loaded) {
      const name = recordRef.current.file ?? (recordRef.current.file = core.fileName({ ...names, date: new Date(recordRef.current.date), result: res }));
      invoke('save_game', { name, pgn }).catch(() => {});
    }

    const title = stateRef.current.playMode === 'manual'
      ? 'Kontrol penuh'
      : `Lawan ${botLabel}`;
    const meanAcc = finalAnalysis
      ? (() => {
          const own = finalAnalysis.details.filter(d => d.color === color);
          return own.length ? own.reduce((s, d) => s + d.accuracy, 0) / own.length : null;
        })()
      : null;

    if (cfg?.learn && exp && played.length >= 10) {
      const turns = finalAnalysis?.evaluations
        ? core.turnsFromReview(played, finalAnalysis.evaluations, color)
        : coachRef.current?.pace.turns(positionContext().moves, [getInitialFen(), ...played.map(m => m.after)], color) || [];
      if (turns.length >= 5) {
        const points = ({ '1-0': color === 'w' ? 1 : 0, '0-1': color === 'b' ? 1 : 0, '1/2-1/2': 0.5 } as Record<string, number>)[res] ?? null;
        exp.learn({ id: recordRef.current.id, date: recordRef.current.date, turns, result: points, pgn, color, title });
      }
    }

    if (stateRef.current.session?.mode === 'supabase') {
      syncGameToCloud(stateRef.current.session, {
        id: recordRef.current.id,
        playedAt: recordRef.current.date,
        playMode: stateRef.current.playMode,
        timeControl: clockRef.current?.control.label || 'Tanpa waktu',
        engine: engineId,
        result: res,
        color,
        title,
        pgn,
        accuracy: meanAcc,
      }).then(ok => {
        if (ok) {
          fetchCloudGames(stateRef.current.session).then(setCloudGames).catch(() => {});
        }
      });
    }
  }, [engineId, engineLabel]);

  const startEngineInit = useCallback(async (targetEngine: EngineId) => {
    const eng = engineRef.current;
    const core = coreRef.current;
    if (!eng || !core) return;
    const token = ++engineTokenRef.current;
    setEngineReady(false);
    setEngineStatus(`Menyiapkan ${core.ENGINES[targetEngine].label}…`);
    try {
      await eng.init(pct => {
        if (token === engineTokenRef.current) {
          setEngineStatus(pct < 100 ? `Mengunduh ${core.ENGINES[targetEngine].label} ${pct}%` : `Menyiapkan ${core.ENGINES[targetEngine].label}…`);
        }
      });
      if (token !== engineTokenRef.current) return;
      setEngineReady(true);
      setEngineStatus(
        targetEngine === 'auto'
          ? 'Otomatis siap dipakai. Engine lain menyusul di latar belakang.'
          : `${core.ENGINES[targetEngine].label} siap dipakai.`,
      );
      board3dRef.current?.nameplate(core.ENGINES[targetEngine].label);
    } catch (error) {
      if (token !== engineTokenRef.current) return;
      setEngineReady(false);
      setEngineStatus('Engine gagal dimuat');
      setNotice(error instanceof Error ? error.message : 'Gagal memuat engine.');
    }
  }, []);

  const chooseEngine = useCallback((next: EngineId) => {
    const eng = engineRef.current;
    if (!eng || next === eng.name || stateRef.current.busy || stateRef.current.analyzing) return;
    coachRef.current?.clear();
    eng.use(next);
    setEngineId(next);
    try { window.localStorage.setItem('pion-engine', next); } catch {}
    startEngineInit(next);
  }, [startEngineInit]);

  const refreshHint = useCallback(() => {
    const s = stateRef.current;
    const coach = coachRef.current;
    if (!coach) return;
    if (s.view !== 'play' || !s.hintsEnabled || !s.engineReady || s.busy || s.ended || s.analyzing || gameRef.current.isGameOver() || !controlsTurn()) {
      coach.clear();
      setCoachState({ status: 'idle' });
      return;
    }
    if (s.hintSkill === 'heaven' && engineRef.current?.name !== 'auto') {
      chooseEngine('auto');
      setNotice('Level Heaven memakai semua engine, jadi engine dipindah ke Otomatis.');
      return;
    }
    coach.update(gameRef.current.fen(), {
      skill: s.hintSkill,
      style: s.hintStyle,
      orientation: s.orientation,
      favorBottom: s.favorBottom,
      ...positionContext(),
    });
  }, [chooseEngine]);

  const celebrateBrilliant = useCallback(async () => {
    const core = coreRef.current;
    const judge = judgeRef.current;
    const played = getHistory();
    const index = played.length - 1;
    const move = played[index];
    if (!core || !judge || !move || !stateRef.current.engineReady) return;
    const uci = move.from + move.to + (move.promotion || '');
    const token = gameTokenRef.current;
    const key = moveKey(move, index);
    if (core.sacrificeFinder(move.before)(uci) < 2) return;
    try {
      if (!await judge.confirm(move.before, uci, positionContext(index))) return;
    } catch { return; }
    const now = getHistory();
    if (token !== gameTokenRef.current || !now[index] || moveKey(now[index], index) !== key) return;
    brilliantSetRef.current.add(key);
    forceRefresh();
    if (settingsRef.current?.celebrate) {
      const own = move.color === stateRef.current.human;
      const who = stateRef.current.playMode === 'manual' ? colorName(move.color) : own ? (stateRef.current.session?.user.username || 'Kamu') : engineLabel;
      const atTop = (stateRef.current.orientation === 'w') === (Number(move.to[1]) <= 4);
      setBrilliantBanner({ who, san: move.san, atTop });
      board3dRef.current?.celebrate(move.to);
      soundRef.current?.playBrilliant();
      setTimeout(() => setBrilliantBanner(null), 2800);
    }
  }, [engineLabel, forceRefresh]);

  const analyzeGame = useCallback(async () => {
    const core = coreRef.current;
    const eng = engineRef.current;
    if (!core || !eng || stateRef.current.analyzing || stateRef.current.busy || !stateRef.current.engineReady) return;
    const reviewedMoves = getHistory();
    if (!reviewedMoves.length) return;
    clockRef.current?.pause();
    coachRef.current?.clear();
    setEnded(true);
    setAnalyzing(true);
    setSelected(null);
    setAnalysis(null);
    setEvaluations([]);
    setAnalysisProgress(0);
    setActiveTab('review');
    persistSession(true, null);

    const positions = Array.from({ length: reviewedMoves.length + 1 }, (_, i) => fenAt(i));
    const reviewBoard = new Chess(getInitialFen());
    const evals: EvaluationPoint[] = [];
    try {
      for (let i = 0; i < positions.length; i++) {
        setAnalysisStatus(`Menganalisis posisi ${i + 1} dari ${positions.length}…`);
        let ev: EvaluationPoint | null = null;
        if (reviewBoard.isCheckmate()) ev = { white: reviewBoard.turn() === 'w' ? -100000 : 100000, depth: 0, bestmove: null };
        else if (reviewBoard.isDraw()) ev = { white: 0, depth: 0, bestmove: null };
        if (!ev) {
          const res = await eng.search(positions[i], { skill: 20, time: 700, depth: 14, ...positionContext(i) });
          ev = { white: core.whiteScore(res, reviewBoard.turn()), depth: Number(res.depth || 0), bestmove: (res.bestmove as string | null) ?? null };
        }
        evals.push(ev);
        setEvaluations([...evals]);
        setAnalysisProgress(Math.round((100 * (i + 1)) / positions.length));
        const next = reviewedMoves[i];
        if (next) reviewBoard.move({ from: next.from, to: next.to, promotion: next.promotion });
      }
      const details: ReviewDetail[] = reviewedMoves.map((move, i) => {
        const acc = core.moveAccuracy(evals[i].white, evals[i + 1].white, move.color);
        const sign = move.color === 'w' ? 1 : -1;
        const isBril = core.isBrilliant(2, evals[i].white * sign, evals[i + 1].white * sign)
          && core.sacrificeFinder(move.before)(move.from + move.to + (move.promotion || '')) >= 2;
        return { ...acc, color: move.color, san: move.san, bestmove: evals[i].bestmove, brilliant: isBril };
      });
      const report: AnalysisReport = { historyAware: true, evaluations: evals, details };
      setAnalysis(report);
      const depths = evals.filter(e => e.depth > 0).map(e => e.depth);
      const brilCount = details.filter(d => d.brilliant).length;
      setAnalysisStatus(`${details.length} langkah ditinjau${brilCount ? ` · ${brilCount} brilliant` : ''} · Depth ${depths.length ? `${Math.min(...depths)}–${Math.max(...depths)}` : 'terminal'}`);
      archiveAndSyncGame(report);
      persistSession(true, report);
    } catch (error) {
      setAnalysisStatus(error instanceof Error ? error.message : 'Analisis terhenti.');
    } finally {
      setAnalyzing(false);
    }
  }, [archiveAndSyncGame, persistSession]);

  const finishAutomatic = useCallback((flagWinner: Color | null = null) => {
    clockRef.current?.pause();
    if (flagWinner) setFlaggedWinner(flagWinner);
    setEnded(true);
    persistSession(true, null, flagWinner);
    archiveAndSyncGame(null, flagWinner ? (flagWinner === 'w' ? '1-0' : '0-1') : undefined);
    if (stateRef.current.engineReady && !flagWinner) {
      analyzeGame();
    }
  }, [analyzeGame, archiveAndSyncGame, persistSession]);

  const playBot = useCallback(async () => {
    const core = coreRef.current;
    const eng = engineRef.current;
    const s = stateRef.current;
    if (!core || !eng || s.view !== 'play' || s.busy || s.ended || s.analyzing || gameRef.current.isGameOver()) return;
    if (s.playMode === 'manual' || gameRef.current.turn() === s.human) {
      refreshHint();
      return;
    }
    if (!s.engineReady) return;
    if (s.botSkill === 'heaven' && eng.name !== 'auto') {
      chooseEngine('auto');
      setNotice('Level Heaven memakai semua engine, jadi engine dipindah ke Otomatis.');
      return;
    }

    coachRef.current?.clear();
    setCoachState({ status: 'idle' });
    setBusy(true);
    const token = gameTokenRef.current;
    const policyRev = sidePolicyRevRef.current;
    let retryPolicy = false;
    try {
      const effectiveSkill = s.botSkill === 'adaptive'
        ? core.resolveAdaptiveSkill(gameRef.current.fen(), { ply: getHistory().length, tracker: botTrackerRef.current })
        : s.botSkill;
      const profile = core.getLevelProfile(effectiveSkill);
      const engineSkill = typeof effectiveSkill === 'number' ? effectiveSkill : (profile.engineSkill ?? 5);
      const sacrificeMode = s.botSkill === 'sacrifice';
      const heaven = s.botSkill === 'heaven';
      const weakened = !sacrificeMode && !heaven && core.isWeakenedSide(gameRef.current.turn(), s.orientation, { favorBottom: s.favorBottom });
      const search = weakened
        ? core.weakSideSearch(profile)
        : s.botSkill === 'adaptive'
          ? core.adaptiveSearch(profile, profile.multiPV, { fen: gameRef.current.fen() })
          : { skill: engineSkill, time: profile.time, depth: profile.depth, multiPV: profile.multiPV };

      const [result, corpus, talMoves] = await Promise.all([
        heaven
          ? eng.council(gameRef.current.fen(), positionContext())
          : eng.turn({ fen: gameRef.current.fen(), moves: positionContext().moves, full: effectiveSkill === 20 }).search(gameRef.current.fen(), { ...search, ...positionContext() }),
        s.botSkill === 'adaptive' && !weakened ? core.gameCorpus.lookup(gameRef.current.fen()) : null,
        sacrificeMode ? core.talHistory(gameRef.current.fen()) : [],
      ]);

      if (token !== gameTokenRef.current) return;
      if (policyRev !== sidePolicyRevRef.current) { retryPolicy = true; return; }
      const practical = s.botSkill === 'adaptive' && !weakened
        ? core.practicalCandidates(gameRef.current.fen(), result, { ...positionContext(), maxConcession: effectiveSkill === 20 ? 0 : 60, playForWin: false })
        : result;
      const choose = s.botSkill === 'adaptive' ? core.chooseAdaptiveMove : core.chooseHumanMove;
      const preferredMove = sacrificeMode ? core.chooseTal(gameRef.current.fen(), practical, { skill: 'sacrifice', ply: getHistory().length, history: talMoves }) : null;
      const picked = heaven
        ? (result as { uci?: string })
        : weakened
          ? core.chooseWorstMove(gameRef.current.fen(), result)
          : choose(gameRef.current.fen(), practical, {
              skill: effectiveSkill,
              ply: getHistory().length,
              ...positionContext(),
              tracker: botTrackerRef.current,
              corpus,
              preferredMove,
              preferAggressive: sacrificeMode,
            });
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(picked.uci || '')) {
        throw new Error('Engine tidak mengembalikan langkah yang valid.');
      }
      const m = picked.uci!;
      const movedColor = gameRef.current.turn();
      const played = gameRef.current.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] || 'q' });
      setPosition(getHistory().length);
      soundRef.current?.playMove(played);
      if (clockRef.current?.enabled && !gameRef.current.isGameOver()) {
        clockRef.current.onMove(movedColor, gameRef.current.turn());
      }
      persistSession();
      forceRefresh();
    } catch (error) {
      if (token === gameTokenRef.current) setNotice(error instanceof Error ? error.message : 'Engine gagal melangkah.');
    } finally {
      if (token === gameTokenRef.current) {
        setBusy(false);
        if (movesBodyRef.current) movesBodyRef.current.scrollTop = movesBodyRef.current.scrollHeight;
        if (!retryPolicy) celebrateBrilliant();
        if (gameRef.current.isGameOver()) finishAutomatic();
        else if (retryPolicy) setTimeout(() => playBot(), 0);
        else setTimeout(() => refreshHint(), 0);
      }
    }
  }, [celebrateBrilliant, chooseEngine, finishAutomatic, forceRefresh, persistSession, refreshHint]);

  const makeHumanMove = useCallback((move: { from: Square; to: Square; promotion?: string }) => {
    try {
      const movedColor = gameRef.current.turn();
      const played = gameRef.current.move(move);
      coachRef.current?.clear();
      setCoachState({ status: 'idle' });
      setSelected(null);
      setPosition(getHistory().length);
      setNotice('');
      soundRef.current?.playMove(played);
      if (clockRef.current?.enabled && !gameRef.current.isGameOver()) {
        clockRef.current.onMove(movedColor, gameRef.current.turn());
      }
      persistSession();
      forceRefresh();
      setTimeout(() => {
        if (movesBodyRef.current) movesBodyRef.current.scrollTop = movesBodyRef.current.scrollHeight;
      }, 0);
      celebrateBrilliant();
      if (gameRef.current.isGameOver()) finishAutomatic();
      else setTimeout(() => playBot(), 0);
    } catch {
      setNotice('Langkah tidak legal. Pilih petak yang ditandai.');
    }
  }, [celebrateBrilliant, finishAutomatic, forceRefresh, persistSession, playBot]);

  const tryPlayMove = useCallback((from: Square, to: Square): boolean => {
    const candidates = gameRef.current.moves({ square: from, verbose: true }).filter(m => m.to === to);
    if (!candidates.length) return false;
    if (candidates.some(m => m.promotion)) {
      if (settingsRef.current?.autoQueen) {
        makeHumanMove({ from, to, promotion: 'q' });
      } else {
        setPendingPromo({ from, to });
      }
      return true;
    }
    makeHumanMove({ from, to });
    return true;
  }, [makeHumanMove]);

  const canInteractBoard = useCallback(() => {
    const s = stateRef.current;
    return s.view === 'play' && !s.busy && !s.ended && !s.analyzing && (s.playMode !== 'bot' || s.engineReady) && controlsTurn() && !gameRef.current.isGameOver();
  }, []);

  const onSquare = useCallback((square: Square) => {
    if (suppressClickRef.current) { suppressClickRef.current = false; return; }
    if (!canInteractBoard()) return;
    if (stateRef.current.position !== getHistory().length) {
      setNotice('Kembali ke langkah terakhir untuk melanjutkan permainan.');
      return;
    }
    const piece = gameRef.current.get(square);
    setSelected(prev => {
      if (prev === square) return null;
      if (prev && tryPlayMove(prev, square)) return null;
      return piece?.color === gameRef.current.turn() ? square : null;
    });
  }, [canInteractBoard, tryPlayMove]);

  finishAutomaticRef.current = finishAutomatic;
  onSquareRef.current = onSquare;

  // Boot auth + sound + clock + core modules STRICTLY ONCE on mount (empty deps).
  useEffect(() => {
    soundRef.current = new SoundEngine(() => ({
      sound: settingsRef.current?.sound ?? true,
      volume: (settingsRef.current?.volume ?? 50) / 100,
    }));

    clockRef.current = new ChessClock({
      onTick: snap => {
        setClockSnap(snap);
        if (snap.running && snap.active && snap.remaining[snap.active] < 10000 && snap.remaining[snap.active] > 0) {
          const sec = Math.ceil(snap.remaining[snap.active] / 1000);
          if (sec !== lastLowTickSecRef.current[snap.active]) {
            lastLowTickSecRef.current[snap.active] = sec;
            soundRef.current?.playClockTick();
          }
        }
      },
      onFlag: loser => {
        const winner: Color = loser === 'w' ? 'b' : 'w';
        setNotice(`Waktu ${colorName(loser).toLowerCase()} habis. ${colorName(winner)} menang.`);
        finishAutomaticRef.current(winner);
      },
    });

    restoreAuthSession().then(restored => {
      if (restored) {
        setSession(restored);
        setView('home');
        if (restored.mode === 'supabase') {
          setSyncNote('Menyinkronkan riwayat dari akun Supabase…');
          fetchCloudGames(restored).then(rows => {
            setCloudGames(rows);
            setSyncNote(rows.length ? 'Tersinkron dengan akun Supabase.' : '');
          }).catch(() => setSyncNote(''));
        }
      } else {
        setView('auth');
      }
      setAuthReady(true);
    });

    let active = true;
    loadCoreModules().then(core => {
      if (!active) return;
      coreRef.current = core;
      const storage = window.localStorage;
      const savedEngine = core.knownEngine(storage.getItem('pion-engine'));
      const eng = new core.PlayEngine(savedEngine);
      eng.onCrew = size => setEngineStatus(`Otomatis siap dipakai dengan ${size} engine.`);
      const exp = new core.Experience(storage);
      const sett = new core.Settings(storage);
      const lineMem = new core.LineMemory(storage);
      setTimeout(() => lineMem.seed(exp.games), 1500);
      const judge = new core.SacrificeJudge(eng);
      const coach = new core.LiveCoach(eng, () => setCoachState({ ...coach.state }), { judge, experience: exp, lineMemory: lineMem });

      engineRef.current = eng;
      experienceRef.current = exp;
      settingsRef.current = sett;
      judgeRef.current = judge;
      coachRef.current = coach;
      botTrackerRef.current = new core.MistakeTracker();

      setEngineId(savedEngine);
      setHintsEnabled(storage.getItem('pion-hints-enabled') !== 'false');
      setFavorBottom(storage.getItem('pion-favor-bottom') === 'true');
      setBotSkill(core.parseSkill(storage.getItem('pion-bot-level') ?? 20, 20));
      setHintSkill(core.parseSkill(storage.getItem('pion-hint-level') ?? 20, 20));
      const st = storage.getItem('pion-hint-style');
      if (st && ['objective', 'nakamura', 'petrosian', 'tal', 'sabotage-top', 'counterattack'].includes(st)) {
        setHintStyle(st as HintStyle);
      }
      const prefView = storage.getItem('pion-board-view');
      setBoardView(prefView === '2d' ? '2d' : ('WebGL2RenderingContext' in window ? '3d' : '2d'));

      // Restore previous game session (stays available via "Lanjutkan partai" on Homepage)
      try {
        const saved = JSON.parse(storage.getItem('pion-session-v1') || 'null') as SavedSession | null;
        if (saved && (saved.pgn || saved.fen)) {
          const g = new Chess();
          if (saved.pgn) g.loadPgn(saved.pgn); else g.load(saved.fen);
          gameRef.current = g;
          setHuman(saved.human === 'b' ? 'b' : 'w');
          setOrientation(saved.human === 'b' ? 'b' : 'w');
          setPlayMode(saved.playMode === 'manual' ? 'manual' : 'bot');
          setEnded(Boolean(saved.ended));
          setFlaggedWinner(saved.flaggedWinner ?? null);
          if (saved.analysis?.historyAware && saved.analysis.evaluations?.length === g.history().length + 1) {
            setAnalysis(saved.analysis);
            setEvaluations(saved.analysis.evaluations);
          }
          if (saved.record?.id) recordRef.current = saved.record;
          setPosition(g.history().length);
          if (saved.clock) clockRef.current?.restore(saved.clock);
        }
      } catch {}

      setCoreReady(true);
    }).catch(err => {
      console.error(err);
      setEngineStatus('Gagal memuat modul inti catur.');
    });

    return () => {
      active = false;
      clockRef.current?.stopTimer();
      board3dRef.current?.dispose();
      // Terminate any spawned WASM engine workers cleanly on unmount
      const eng = engineRef.current as unknown as { worker?: { terminate(): void }; use?: (n: EngineId) => void } | null;
      if (eng) {
        eng.use?.('reckless');
        eng.worker?.terminate?.();
      }
    };
  }, []);

  // Start the WASM engine lazily ONLY once the user has entered the app (past Auth).
  useEffect(() => {
    if (!coreReady || !session || engineStartedRef.current || !engineRef.current) return;
    engineStartedRef.current = true;
    startEngineInit(engineRef.current.name);
  }, [coreReady, session, startEngineInit]);

  // Keyboard arrow navigation in Play view
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (stateRef.current.view !== 'play' || modal) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag && ['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); setPosition(p => Math.max(0, p - 1)); setSelected(null); }
      if (e.key === 'ArrowRight') { e.preventDefault(); setPosition(p => Math.min(getHistory().length, p + 1)); setSelected(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal]);

  // Pointer drag handlers for 2D & 3D board
  useEffect(() => {
    const squareAtPoint = (clientX: number, clientY: number): Square | null => {
      if (board3dRef.current) return board3dRef.current.squareAt(clientX, clientY) as Square | null;
      const el = document.elementFromPoint(clientX, clientY)?.closest('.square') as HTMLElement | null;
      if (el?.dataset.square) return el.dataset.square as Square;
      const rect = boardGridRef.current?.getBoundingClientRect();
      if (!rect || !rect.width || !rect.height) return null;
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
      const col = Math.min(7, Math.max(0, Math.floor(((clientX - rect.left) / rect.width) * 8)));
      const row = Math.min(7, Math.max(0, Math.floor(((clientY - rect.top) / rect.height) * 8)));
      const file = stateRef.current.orientation === 'w' ? col : 7 - col;
      const rank = stateRef.current.orientation === 'w' ? 8 - row : row + 1;
      return `${String.fromCharCode(97 + file)}${rank}` as Square;
    };

    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || (event.pointerId !== undefined && drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
        drag.active = true;
        setSelected(drag.from);
        if (board3dRef.current) { board3dRef.current.dragTo(drag.from, event.clientX, event.clientY); return; }
        const ghost = document.createElement('img');
        ghost.className = 'drag-piece';
        ghost.src = drag.src;
        ghost.alt = '';
        ghost.draggable = false;
        ghost.style.width = `${drag.size * 0.9}px`;
        ghost.style.height = `${drag.size * 0.9}px`;
        document.body.append(ghost);
        drag.ghost = ghost;
      }
      if (board3dRef.current) { board3dRef.current.dragTo(drag.from, event.clientX, event.clientY); return; }
      if (drag.ghost) {
        drag.ghost.style.left = `${event.clientX}px`;
        drag.ghost.style.top = `${event.clientY}px`;
      }
    };

    const finish = (event: PointerEvent, canceled: boolean) => {
      const drag = dragRef.current;
      if (!drag || (event.pointerId !== undefined && drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
      dragRef.current = null;
      drag.ghost?.remove();
      board3dRef.current?.endDrag();
      if (!drag.active) return;
      suppressClickRef.current = true;
      setTimeout(() => { suppressClickRef.current = false; }, 0);
      if (canceled) { setSelected(null); return; }
      const target = squareAtPoint(event.clientX, event.clientY);
      if (!target || target === drag.from) { setSelected(drag.from); return; }
      if (!tryPlayMove(drag.from, target)) setSelected(null);
    };

    window.addEventListener('pointermove', onMove);
    const onUp = (e: PointerEvent) => finish(e, false);
    const onCancel = (e: PointerEvent) => finish(e, true);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [tryPlayMove]);

  const startDrag = useCallback((square: Square, el: HTMLElement, event: { button?: number; clientX: number; clientY: number; pointerId?: number }) => {
    if ((event.button !== undefined && event.button !== 0) || !canInteractBoard() || stateRef.current.position !== getHistory().length) return;
    const piece = gameRef.current.get(square);
    if (!piece || piece.color !== gameRef.current.turn()) return;
    dragRef.current?.ghost?.remove();
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      from: square,
      src: `/pieces/${piece.color}${piece.type.toUpperCase()}.svg`,
      size: rect.width || 64,
      startX: event.clientX,
      startY: event.clientY,
      pointerId: event.pointerId,
      active: false,
      ghost: null,
    };
  }, [canInteractBoard]);

  const playBotRef = useRef(playBot);
  playBotRef.current = playBot;

  // Trigger bot / hint whenever entering Play view or engine becomes ready
  useEffect(() => {
    if (view === 'play' && engineReady && !ended && !analyzing) {
      playBotRef.current();
    }
  }, [view, engineReady, ended, analyzing]);

  startDragRef.current = startDrag;

  // Manage Three.js 3D board lifecycle cleanly when in Play view (never recreate on callbacks)
  useEffect(() => {
    if (view !== 'play' || !coreReady || boardView !== '3d' || !boardSurfaceRef.current) {
      if (board3dRef.current) {
        board3dRef.current.dispose();
        board3dRef.current = null;
      }
      return;
    }
    const core = coreRef.current;
    if (!core || board3dRef.current) return;
    try {
      const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      const b3d = core.createBoard3d(boardSurfaceRef.current, {
        reducedMotion: reduced,
        onPick: (sq: string) => onSquareRef.current(sq as Square),
        onPress: (sq: string, canvas: HTMLElement, ev: PointerEvent) => {
          if (sq) startDragRef.current(sq as Square, canvas, ev);
          return Boolean(dragRef.current);
        },
      });
      b3d.nameplate(enginesMap[engineRef.current?.name ?? 'reckless']?.label ?? 'Reckless');
      board3dRef.current = b3d;
      forceRefresh();
    } catch {
      setBoardView('2d');
      setNotice('Papan 3D tidak didukung di perangkat ini. Papan 2D dipakai.');
    }
  }, [view, coreReady, boardView, forceRefresh]);

  const legalMoves = useMemo(
    () => (selected ? gameRef.current.moves({ square: selected, verbose: true }) : []),
    [selected, tickRender],
  );

  // Derived view board & current hint
  const moves = getHistory();
  const viewBoard = useMemo(() => new Chess(fenAt(position)), [position, tickRender]);
  const lastMove = position > 0 ? moves[position - 1] : null;
  const activeHint = (
    hintsEnabled && !busy && !ended && !analyzing && controlsTurn()
    && position === moves.length && coachState.status === 'ready'
    && coachState.fen === gameRef.current.fen() && coachState.skill === hintSkill
    && coachState.style === hintStyle && coachState.orientation === orientation
    && coachState.favorBottom === favorBottom
  ) ? coachState : null;

  // Keep 3D board synced with latest board state
  useEffect(() => {
    const b3d = board3dRef.current;
    if (!b3d || view !== 'play') return;
    const checkSq = viewBoard.isCheck() ? viewBoard.findPiece({ type: 'k', color: viewBoard.turn() })[0] : null;
    b3d.update({
      fen: viewBoard.fen(),
      ply: position,
      orientation,
      selected,
      mate: viewBoard.isCheckmate(),
      last: lastMove && {
        from: lastMove.from,
        to: lastMove.to,
        promotion: lastMove.promotion,
        captureSquare: lastMove.isEnPassant?.() ? lastMove.to[0] + lastMove.from[1] : lastMove.to,
      },
      targets: settingsRef.current?.showMoves === false ? [] : legalMoves.map(m => ({ square: m.to, capture: Boolean(m.captured) })),
      check: checkSq,
      hint: activeHint?.move ? { from: activeHint.move.from, to: activeHint.move.to } : null,
      canMove: (sq: string) => canInteractBoard() && position === moves.length && Boolean(sq) && (gameRef.current.get(sq as Square)?.color === gameRef.current.turn() || legalMoves.some(m => m.to === sq)),
    });
  }, [view, viewBoard, position, orientation, selected, lastMove, legalMoves, activeHint, canInteractBoard, moves.length, tickRender]);

  // Launch a brand-new game from Homepage or Quick Modal
  const startNewGame = useCallback((cfg: GameLaunchConfig) => {
    if (!stateRef.current.analyzing) archiveAndSyncGame();
    recordRef.current = freshRecord();
    coachRef.current?.clear();
    coachRef.current?.resetTracker();
    botTrackerRef.current?.reset();
    brilliantSetRef.current.clear();
    gameTokenRef.current++;
    gameRef.current = new Chess();

    const resolvedColor: Color = cfg.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : cfg.color;
    setPlayMode(cfg.playMode);
    setHuman(resolvedColor);
    setOrientation(resolvedColor);
    setBotSkill(cfg.botSkill);
    setHintSkill(cfg.hintSkill);
    setHintStyle(cfg.hintStyle);
    setPosition(0);
    setSelected(null);
    setBusy(false);
    setEnded(false);
    setFlaggedWinner(null);
    setAnalysis(null);
    setEvaluations([]);
    setActiveTab('game');
    setNotice('');
    lastLowTickSecRef.current = { w: -1, b: -1 };

    try {
      window.localStorage.setItem('pion-bot-level', String(cfg.botSkill));
      window.localStorage.setItem('pion-hint-level', String(cfg.hintSkill));
      window.localStorage.setItem('pion-hint-style', cfg.hintStyle);
    } catch {}

    if (cfg.engine !== engineRef.current?.name) {
      chooseEngine(cfg.engine);
    }

    clockRef.current?.reset(cfg.timeControl);
    if (cfg.timeControl.mode !== 'none') {
      clockRef.current?.start('w');
    }

    setView('play');
    forceRefresh();
    setTimeout(() => {
      persistSession(false, null, null);
      playBot();
    }, 30);
  }, [archiveAndSyncGame, chooseEngine, forceRefresh, persistSession, playBot]);

  const handleImportPosition = useCallback((rawText: string): string | null => {
    const text = rawText.trim();
    if (!text) return 'Tempel FEN atau PGN terlebih dahulu.';
    try {
      const next = new Chess();
      if (text.split(/\s+/).length === 6 && text.includes('/')) next.load(text);
      else next.loadPgn(text);
      if (!stateRef.current.analyzing) archiveAndSyncGame();
      coachRef.current?.clear();
      coachRef.current?.resetTracker();
      botTrackerRef.current?.reset();
      gameTokenRef.current++;
      gameRef.current = next;
      recordRef.current = freshRecord(next.history().length);
      if (stateRef.current.playMode === 'bot') {
        setHuman(next.turn());
        setOrientation(next.turn());
      }
      setPosition(next.history().length);
      setSelected(null);
      setEnded(next.isGameOver());
      setFlaggedWinner(null);
      setAnalysis(null);
      setEvaluations([]);
      setActiveTab('game');
      clockRef.current?.reset({ mode: 'none' });
      setView('play');
      setNotice('Posisi berhasil dimuat.');
      persistSession(next.isGameOver(), null, null);
      forceRefresh();
      setTimeout(() => refreshHint(), 30);
      return null;
    } catch (err) {
      return `Posisi tidak bisa dimuat. ${err instanceof Error ? err.message : ''}`;
    }
  }, [archiveAndSyncGame, forceRefresh, persistSession, refreshHint]);

  const handleOpenEarlierGame = useCallback((item: RecentGameItem) => {
    try {
      const next = new Chess();
      next.loadPgn(item.pgn);
      archiveAndSyncGame();
      gameTokenRef.current++;
      coachRef.current?.clear();
      clockRef.current?.reset({ mode: 'none' });
      gameRef.current = next;
      recordRef.current = { ...freshRecord(next.history().length, item.id), date: item.date };
      setHuman(item.color);
      setOrientation(item.color);
      setPosition(next.history().length);
      setSelected(null);
      setBusy(false);
      setEnded(true);
      setFlaggedWinner(null);
      setAnalysis(null);
      setEvaluations([]);
      setActiveTab('review');
      setView('play');
      setNotice('Partai lama dibuka. Pilih Analisis permainan untuk meninjaunya.');
      forceRefresh();
    } catch {
      setNotice('Partai itu tidak bisa dibuka.');
    }
  }, [archiveAndSyncGame, forceRefresh]);

  const mergedRecentGames = useMemo<RecentGameItem[]>(() => {
    const map = new Map<string, RecentGameItem>();
    for (const cg of cloudGames) map.set(cg.id, cg);
    for (const lg of experienceRef.current?.games ?? []) {
      if (!map.has(lg.id)) {
        const res = lg.result === 1 ? (lg.color === 'w' ? '1-0' : '0-1') : lg.result === 0 ? (lg.color === 'w' ? '0-1' : '1-0') : lg.result === 0.5 ? '1/2-1/2' : '*';
        map.set(lg.id, {
          id: lg.id,
          date: lg.date,
          title: lg.title,
          result: res,
          color: lg.color,
          pgn: lg.pgn,
          accuracy: typeof lg.accuracy === 'number' ? lg.accuracy : null,
          source: 'local',
        });
      }
    }
    return [...map.values()].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [cloudGames, tickRender]);

  // Go to Home (pause active clock cleanly so player doesn't lose on time while in lobby)
  const goHome = () => {
    if (!session) { setView('auth'); return; }
    clockRef.current?.pause();
    setView('home');
  };

  const handleResumeFromHome = () => {
    setView('play');
    if (clockRef.current?.enabled && !ended && !gameRef.current.isGameOver()) {
      clockRef.current.resume(gameRef.current.turn());
    }
  };

  const handleAuthSuccess = (nextSession: AuthSession) => {
    setSession(nextSession);
    setView('home');
    if (nextSession.mode === 'supabase') {
      setSyncNote('Menyinkronkan riwayat dari akun Supabase…');
      fetchCloudGames(nextSession).then(rows => {
        setCloudGames(rows);
        setSyncNote(rows.length ? 'Tersinkron dengan akun Supabase.' : '');
      }).catch(() => setSyncNote(''));
    } else {
      setCloudGames([]);
      setSyncNote('');
    }
  };

  const handleLogout = async () => {
    clockRef.current?.pause();
    await signOutAll();
    setSession(null);
    setCloudGames([]);
    setView('auth');
  };

  const handleUndo = () => {
    if (busy || ended || analyzing || !moves.length) return;
    coachRef.current?.clear();
    coachRef.current?.resetTracker();
    botTrackerRef.current?.reset();
    gameRef.current.undo();
    if (playMode === 'bot' && gameRef.current.turn() !== human && getHistory().length) gameRef.current.undo();
    setPosition(getHistory().length);
    setSelected(null);
    persistSession();
    forceRefresh();
    setTimeout(() => playBot(), 0);
  };

  const handleExportCurrentPgn = () => {
    const core = coreRef.current;
    if (!core) return;
    const botLabel = `${engineLabel} (${LEVELS[String(botSkill)]?.[0] || 'Maksimal'})`;
    const names = playMode === 'manual'
      ? { white: 'Pemain Putih', black: 'Pemain Hitam' }
      : human === 'w'
        ? { white: session?.user.username || 'Kamu', black: botLabel }
        : { white: botLabel, black: session?.user.username || 'Kamu' };
    const pgn = core.buildPgn(gameRef.current, { ...names, date: new Date(recordRef.current.date), analysis });
    const url = URL.createObjectURL(new Blob([pgn], { type: 'application/x-chess-pgn' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = core.fileName({ ...names, date: new Date(recordRef.current.date), result: core.resultOf(gameRef.current) });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice('PGN permainan diekspor.');
  };

  const handleExportAllPgn = () => {
    const all = mergedRecentGames.map(g => g.pgn).filter(Boolean).join('\n\n');
    if (!all) return;
    const url = URL.createObjectURL(new Blob([all], { type: 'application/x-chess-pgn' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'crescendo-semua-partai.pgn';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const resultTitle = () => {
    if (flaggedWinner) return `${colorName(flaggedWinner)} menang (waktu habis)`;
    if (gameRef.current.isCheckmate()) {
      const winner: Color = gameRef.current.turn() === 'w' ? 'b' : 'w';
      return playMode === 'manual' ? `${colorName(winner)} menang` : winner === human ? 'Kamu menang' : `${engineLabel} menang`;
    }
    const dr = coreRef.current?.drawReason(gameRef.current);
    if (dr) return dr.title;
    if (gameRef.current.isDraw()) return 'Permainan remis';
    return 'Sesi latihan selesai';
  };

  const statusText = () => {
    if (analyzing) return `${engineLabel} meninjau permainan…`;
    if (flaggedWinner) return `Waktu habis · ${resultTitle()}`;
    if (gameRef.current.isCheckmate()) return `Skakmat · ${resultTitle()}`;
    const dr = coreRef.current?.drawReason(gameRef.current);
    if (dr) return dr.title;
    if (gameRef.current.isDraw()) return 'Remis';
    if (ended) return 'Sesi latihan selesai';
    if (!engineReady && playMode === 'bot') return 'Menyiapkan engine…';
    if (busy) return `${engineLabel} sedang berpikir…`;
    if (position !== moves.length) return 'Meninjau posisi · kembali ke langkah terakhir untuk bermain';
    if (playMode === 'manual') return `Giliran ${colorName(gameRef.current.turn()).toLowerCase()} · kamu kendalikan${gameRef.current.isCheck() ? ' · skak' : ''}`;
    return gameRef.current.turn() === human ? `Giliranmu${gameRef.current.isCheck() ? ' · Rajamu dalam skak' : ''}` : `Giliran ${engineLabel}`;
  };

  const evalScore = evaluations[position]?.white ?? activeHint?.white;
  const evalHeight = evalScore == null ? '50%' : `${Math.max(3, Math.min(97, 50 + evalScore / 20))}%`;
  const evalLabel = evalScore == null ? '—' : (coreRef.current?.displayScore(evalScore) ?? String(evalScore));

  const topColor: Color = orientation === 'w' ? 'b' : 'w';
  const bottomColor: Color = orientation;
  const timedEnabled = clockSnap.control.mode !== 'none';

  const clockClass = (c: Color) => {
    const parts = ['clock-readout'];
    if (clockSnap.flagged === c) parts.push('flagged');
    else if (clockSnap.active === c && clockSnap.running) {
      parts.push('active');
      if (clockSnap.remaining[c] < 20000) parts.push('low');
    } else if (clockSnap.remaining[c] < 20000 && timedEnabled) {
      parts.push('low');
    }
    return parts.join(' ');
  };

  const launchConfig: GameLaunchConfig = {
    playMode,
    timeControl: clockSnap.control,
    engine: engineId,
    color: human,
    botSkill,
    hintSkill,
    hintStyle,
  };

  const meanAcc = (c: Color) => {
    if (!analysis) return '—';
    const vals = analysis.details.filter(d => d.color === c);
    return vals.length ? `${(vals.reduce((s, d) => s + d.accuracy, 0) / vals.length).toFixed(1)}%` : '—';
  };

  const evalChartPath = useMemo(() => {
    if (!evaluations.length) return '';
    const w = 360, h = 90, pad = 7, denom = Math.max(1, moves.length);
    const pts = evaluations.map((e, i) => [pad + (i * (w - 2 * pad)) / denom, h / 2 - Math.tanh(e.white / 500) * (h / 2 - pad)]);
    return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  }, [evaluations, moves.length]);

  const hintArrowCoords = useMemo(() => {
    if (!activeHint?.move) return null;
    const center = (sq: string) => {
      const f = sq.charCodeAt(0) - 97;
      const r = Number(sq[1]);
      return [(orientation === 'w' ? f : 7 - f) * 100 + 50, (orientation === 'w' ? 8 - r : r - 1) * 100 + 50];
    };
    const [x1, y1] = center(activeHint.move.from);
    const [x2, y2] = center(activeHint.move.to);
    const len = Math.hypot(x2 - x1, y2 - y1) || 1;
    return { x1, y1, endX: x2 - ((x2 - x1) / len) * 22, endY: y2 - ((y2 - y1) / len) * 22 };
  }, [activeHint, orientation]);

  const moveRows = useMemo(() => {
    const rows: Array<{ num: number; white?: { move: Move; index: number }; black?: { move: Move; index: number } }> = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const num = Number(m.before.split(' ')[5]);
      let row = rows.at(-1);
      if (!row || row.num !== num) { row = { num }; rows.push(row); }
      if (m.color === 'w') row.white = { move: m, index: i };
      else row.black = { move: m, index: i };
    }
    return rows;
  }, [moves]);

  const currentReviewDetail = position > 0 && analysis ? analysis.details[position - 1] : null;
  const currentReviewMove = position > 0 ? moves[position - 1] : null;

  return (
    <>
      <header className="header">
        <button type="button" className="brand" aria-label="Crescendo beranda" onClick={goHome}>
          <span className="brand-icon" aria-hidden="true">
            <svg viewBox="0 0 64 64">
              <g fill="currentColor">
                <circle cx="8" cy="36" r="4.5" /><path d="M6 39h4l2.5 13h-9Z" />
                <circle cx="20" cy="30" r="4.5" /><path d="M18 33h4l2.5 19h-9Z" />
                <circle cx="32" cy="23" r="4.5" /><path d="M30 26h4l2.5 26h-9Z" />
                <circle cx="44" cy="16" r="4.5" /><path d="M42 19h4l2.5 33h-9Z" />
                <circle cx="56" cy="8" r="4.5" /><path d="M54 11h4l2.5 41h-9Z" />
                <path d="M3 54h58v5H3Z" />
              </g>
            </svg>
          </span>
          Crescendo
        </button>

        <nav aria-label="Navigasi">
          {session && (
            <button type="button" className={`text-btn${view === 'home' ? ' active-nav' : ''}`} onClick={goHome}>
              Beranda
            </button>
          )}
          <button
            type="button"
            className={`text-btn${musicOpen || musicPlaying ? ' active-nav' : ''}`}
            aria-expanded={musicOpen}
            aria-controls="musicDrawer"
            onClick={() => setMusicOpen(v => !v)}
          >
            {musicPlaying ? 'Musik (Aktif)' : 'Musik'}
          </button>
          {session && (
            <button type="button" className="text-btn" onClick={() => setModal('history')}>Riwayat</button>
          )}
          <button type="button" className="text-btn" onClick={() => setModal('help')}>Panduan</button>
          <button type="button" className="text-btn" onClick={() => setModal('settings')}>Pengaturan</button>
          {session && (
            <button type="button" className="account-chip" onClick={goHome}>
              {session.user.username}
            </button>
          )}
          {view === 'play' && (
            <button type="button" className="primary" disabled={analyzing} onClick={() => setModal('new')}>
              Permainan baru
            </button>
          )}
        </nav>
      </header>

      {!authReady ? (
        <main style={{ padding: '48px 28px', textAlign: 'center', color: 'var(--muted)' }}>
          Menyiapkan ruang latihan Crescendo…
        </main>
      ) : view === 'auth' ? (
        <AuthScreen onSuccess={handleAuthSuccess} />
      ) : view === 'home' && session ? (
        <HomeLobby
          session={session}
          engines={enginesMap}
          initialConfig={launchConfig}
          canResume={moves.length > 0 && !ended && !gameRef.current.isGameOver()}
          resumeSummary={`${moves.length} langkah · ${playMode === 'manual' ? 'Kontrol penuh' : `Lawan ${engineLabel}`} · ${clockSnap.control.label}`}
          recentGames={mergedRecentGames}
          syncNote={syncNote}
          onStartGame={startNewGame}
          onResumeGame={handleResumeFromHome}
          onOpenImport={() => setModal('import')}
          onOpenHistory={() => setModal('history')}
          onOpenGame={handleOpenEarlierGame}
          onGoAuth={() => setView('auth')}
          onLogout={handleLogout}
        />
      ) : (
        <main>
          <div className="workspace">
            <section className="play-area" aria-label="Papan permainan">
              <div className="player-row">
                <div className="avatar bot-avatar" aria-hidden="true">♞</div>
                <div>
                  <strong>
                    {playMode === 'manual' ? colorName(topColor) : engineLabel}{' '}
                    <span className="tag">{playMode === 'manual' ? 'Kamu kendalikan' : LEVELS[String(botSkill)]?.[0]}</span>
                  </strong>
                  <small>
                    {playMode === 'manual'
                      ? 'Mode kontrol penuh'
                      : botSkill === 'heaven'
                        ? 'God · semua engine bersama'
                        : botSkill === 20
                          ? 'Engine maksimal · tanpa kesalahan sengaja'
                          : botSkill === 'adaptive'
                            ? 'Adaptif · ritme manusia campuran'
                            : `Gaya manusia · Level ${LEVELS[String(botSkill)]?.[1] ?? 1}`}
                  </small>
                </div>
                <div className="row-right">
                  {timedEnabled && (
                    <div className={clockClass(topColor)} aria-label={`Sisa waktu ${colorName(topColor)}`}>
                      {formatClock(clockSnap.remaining[topColor])}
                    </div>
                  )}
                  <div className="engine-badge">{engineReady ? 'Engine siap' : 'Memuat engine…'}</div>
                </div>
              </div>

              <div className="board-wrap">
                <div className="eval-track" title="Evaluasi dari sudut pandang putih">
                  <div style={{ height: evalHeight }} />
                  <span>{evalLabel}</span>
                </div>

                <div ref={boardSurfaceRef} className={`board-surface${boardView === '3d' && board3dRef.current ? ' is-3d' : ''}`}>
                  <div ref={boardGridRef} className="board" role="group" aria-label="Papan catur">
                    {Array.from({ length: 64 }, (_, idx) => {
                      const row = Math.floor(idx / 8);
                      const col = idx % 8;
                      const file = orientation === 'w' ? col : 7 - col;
                      const rank = orientation === 'w' ? 8 - row : row + 1;
                      const sq = `${String.fromCharCode(97 + file)}${rank}` as Square;
                      const piece = viewBoard.get(sq);
                      const isDark = (file + rank) % 2 === 1;
                      const isLast = Boolean(lastMove && (lastMove.from === sq || lastMove.to === sq));
                      const isSel = selected === sq;
                      const isSug = Boolean(activeHint?.move && (activeHint.move.from === sq || activeHint.move.to === sq));
                      const isCheck = Boolean(piece?.type === 'k' && piece.color === viewBoard.turn() && viewBoard.isCheck());
                      const isLegalTarget = settingsRef.current?.showMoves !== false && legalMoves.some(m => m.to === sq);
                      const cls = [
                        'square',
                        isDark ? 'dark' : '',
                        isLast ? 'last' : '',
                        isSel ? 'selected' : '',
                        isSug ? 'suggested' : '',
                        isCheck ? 'check' : '',
                      ].filter(Boolean).join(' ');

                      return (
                        <button
                          key={sq}
                          type="button"
                          className={cls}
                          data-square={sq}
                          aria-label={`${sq}${piece ? `, ${piece.color === 'w' ? 'putih' : 'hitam'} ${PIECE_NAMES[piece.type]}` : ''}`}
                          aria-pressed={isSel}
                          onPointerDown={e => startDrag(sq, e.currentTarget, e)}
                          onClick={() => onSquare(sq)}
                        >
                          {piece && (
                            <img
                              src={`/pieces/${piece.color}${piece.type.toUpperCase()}.svg`}
                              alt=""
                              width={64}
                              height={64}
                              draggable={false}
                            />
                          )}
                          {isLegalTarget && <span className={piece ? 'capture-dot' : 'dot'} />}
                          {col === 0 && <span className="rank">{rank}</span>}
                          {row === 7 && <span className="file">{String.fromCharCode(97 + file)}</span>}
                        </button>
                      );
                    })}
                  </div>

                  {hintArrowCoords && (
                    <svg className="hint-arrow" viewBox="0 0 800 800" aria-hidden="true">
                      <defs>
                        <marker id="hintArrowHead" markerWidth="4" markerHeight="4" refX="2.5" refY="2" orient="auto">
                          <path d="M0,0 L4,2 L0,4 Z" fill="#d98a12" />
                        </marker>
                      </defs>
                      <line x1={hintArrowCoords.x1} y1={hintArrowCoords.y1} x2={hintArrowCoords.endX} y2={hintArrowCoords.endY} stroke="#f7e8c8" strokeWidth="15" strokeLinecap="round" opacity=".7" />
                      <line x1={hintArrowCoords.x1} y1={hintArrowCoords.y1} x2={hintArrowCoords.endX} y2={hintArrowCoords.endY} stroke="#d98a12" strokeWidth="9" strokeLinecap="round" markerEnd="url(#hintArrowHead)" opacity=".9" />
                    </svg>
                  )}

                  {brilliantBanner && (
                    <div className={`brilliant-banner${brilliantBanner.atTop ? ' at-top' : ''}`} role="status">
                      <strong>Brilliant!!</strong>
                      <span>{brilliantBanner.who} berkorban dengan {brilliantBanner.san}</span>
                    </div>
                  )}
                </div>
              </div>

              <div className="player-row bottom-player">
                <div className="avatar human-avatar" aria-hidden="true">♙</div>
                <div>
                  <strong>
                    {playMode === 'manual' ? colorName(bottomColor) : (session?.user.username || 'Kamu')}{' '}
                    <span className="tag">{playMode === 'manual' ? 'Kamu kendalikan' : colorName(human)}</span>
                  </strong>
                  <small aria-live="polite">{statusText()}</small>
                </div>
                <div className="turn-indicator" style={{ background: !ended && controlsTurn() ? 'var(--accent)' : 'var(--line)' }} />
                {timedEnabled && (
                  <div className={clockClass(bottomColor)} aria-label={`Sisa waktu ${colorName(bottomColor)}`}>
                    {formatClock(clockSnap.remaining[bottomColor])}
                  </div>
                )}
                <div className="board-tools">
                  <div className="view-switch" role="group" aria-label="Tampilan papan">
                    <button type="button" aria-pressed={boardView === '3d'} onClick={() => { setBoardView('3d'); try { window.localStorage.setItem('pion-board-view', '3d'); } catch {} }}>3D</button>
                    <button type="button" aria-pressed={boardView === '2d'} onClick={() => { setBoardView('2d'); try { window.localStorage.setItem('pion-board-view', '2d'); } catch {} }}>2D</button>
                  </div>
                  <button type="button" className="tool-btn" onClick={() => { setOrientation(o => (o === 'w' ? 'b' : 'w')); sidePolicyRevRef.current++; coachRef.current?.clear(); setTimeout(() => refreshHint(), 0); }}>
                    Balik papan
                  </button>
                  <button type="button" className="tool-btn" disabled={busy || ended || analyzing || !moves.length} onClick={handleUndo}>
                    Batalkan
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    aria-pressed={settingsRef.current?.sound ?? true}
                    onClick={() => {
                      const s = settingsRef.current;
                      if (!s) return;
                      s.set('sound', !s.sound);
                      forceRefresh();
                      if (s.sound) soundRef.current?.playMove();
                    }}
                  >
                    Suara
                  </button>
                </div>
              </div>

              <div className="notice-row">
                <div className="notice" role="status">{notice}</div>
                {timedEnabled && <span className="time-badge">{clockSnap.control.label}</span>}
              </div>
            </section>

            <aside className="sidebar">
              <div className="tabs">
                <button type="button" className={activeTab === 'game' ? 'active' : ''} onClick={() => setActiveTab('game')}>Permainan</button>
                <button type="button" className={activeTab === 'review' ? 'active' : ''} onClick={() => setActiveTab('review')}>Analisis</button>
              </div>

              {activeTab === 'game' ? (
                <section className="panel-scroll">
                  <div className={`hint-card${activeHint?.brilliant ? ' hint-brilliant' : ''}`}>
                    <div className="hint-heading">
                      <h2>Saran langkah</h2>
                      <button
                        type="button"
                        className="hint-toggle"
                        aria-pressed={hintsEnabled}
                        onClick={() => {
                          const next = !hintsEnabled;
                          setHintsEnabled(next);
                          try { window.localStorage.setItem('pion-hints-enabled', String(next)); } catch {}
                          setTimeout(() => refreshHint(), 0);
                        }}
                      >
                        {hintsEnabled ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </div>
                    <p className="hint-status" role="status" aria-live="polite">
                      {!hintsEnabled
                        ? 'Saran dimatikan.'
                        : ended || gameRef.current.isGameOver() || analyzing
                          ? 'Sesi selesai. Lihat ulasan di tab Analisis.'
                          : !engineReady
                            ? 'Menunggu engine siap…'
                            : busy || !controlsTurn()
                              ? `Saran diperbarui setelah ${engineLabel} bergerak.`
                              : coachState.status === 'loading'
                                ? (hintSkill === 'heaven' ? 'Semua engine sedang berpikir bersama…' : `Mencari saran level ${LEVELS[String(hintSkill)]?.[0]}…`)
                                : coachState.status === 'error'
                                  ? `Saran belum tersedia. ${coachState.message || ''}`
                                  : activeHint
                                    ? (hintSkill === 'heaven' ? 'Heaven · gaya God' : `Saran ${LEVELS[String(hintSkill)]?.[0]}`)
                                    : 'Rekomendasi otomatis saat giliranmu.'}
                    </p>

                    {activeHint?.move && (
                      <div>
                        <div className="hint-main">
                          <strong>{activeHint.move.san}</strong>
                          <span>
                            {PIECE_NAMES[activeHint.move.piece]} {activeHint.move.from} → {activeHint.move.to}
                            {activeHint.move.promotion ? ` · promosi ${PIECE_NAMES[activeHint.move.promotion]}` : ''}
                          </span>
                        </div>
                        <p className="hint-reason">{activeHint.reason}</p>
                        <button
                          type="button"
                          className="primary wide hint-play"
                          onClick={() => makeHumanMove({
                            from: activeHint.move!.from as Square,
                            to: activeHint.move!.to as Square,
                            promotion: activeHint.move!.promotion,
                          })}
                        >
                          Jalankan langkah ini
                        </button>
                        <div className="hint-bottom">
                          <small>
                            Posisi putih {coreRef.current?.displayScore(activeHint.white ?? 0) ?? '0.0'} · Depth {activeHint.depth}
                            {activeHint.council ? ` · ${activeHint.council} engine` : ''}
                          </small>
                          <button type="button" className="text-btn" onClick={() => setSelected(activeHint.move!.from as Square)}>
                            Sorot bidak
                          </button>
                        </div>
                      </div>
                    )}
                    {coachState.status === 'error' && (
                      <button type="button" className="text-btn" onClick={refreshHint}>Coba lagi</button>
                    )}
                  </div>

                  <div className="settings-box">
                    <div className="setting">
                      <label htmlFor="sideHintLevel">Level saran</label>
                      <select
                        id="sideHintLevel"
                        value={String(hintSkill)}
                        onChange={e => {
                          const v = e.target.value;
                          const next: SkillLevel = (v === 'adaptive' || v === 'sacrifice' || v === 'heaven') ? v : (Number(v) as SkillLevel);
                          setHintSkill(next);
                          try { window.localStorage.setItem('pion-hint-level', String(next)); } catch {}
                          setTimeout(() => refreshHint(), 0);
                        }}
                      >
                        <option value="0">Santai · kasual</option>
                        <option value="5">Menengah · seimbang</option>
                        <option value="12">Menantang · tajam</option>
                        <option value="20">Maksimal · terkuat</option>
                        <option value="adaptive">Adaptif · mengikuti lawan</option>
                        <option value="sacrifice">Sacrifice · pengorbanan sehat</option>
                        <option value="heaven">Heaven · semua engine</option>
                      </select>
                    </div>

                    <div className="setting">
                      <label htmlFor="sideHintStyle">Gaya main</label>
                      <select
                        id="sideHintStyle"
                        value={hintStyle}
                        disabled={hintSkill === 'heaven'}
                        onChange={e => {
                          const next = e.target.value as HintStyle;
                          setHintStyle(next);
                          try { window.localStorage.setItem('pion-hint-style', next); } catch {}
                          setTimeout(() => refreshHint(), 0);
                        }}
                      >
                        <option value="counterattack">Counterattacking Chess</option>
                        <option value="nakamura">Nakamura · Taktis &amp; Pragmatis</option>
                        <option value="petrosian">Petrosian · Pertahanan posisi</option>
                        <option value="tal">Mikhail Tal · Sacrifice &amp; Attack</option>
                        <option value="objective">Objektif · pilihan engine</option>
                        <option value="sabotage-top">Asimetris · atas jebakan</option>
                      </select>
                    </div>

                    {playMode === 'bot' && (
                      <div className="setting">
                        <label htmlFor="sideBotLevel">Level bot</label>
                        <select
                          id="sideBotLevel"
                          disabled={busy || analyzing}
                          value={String(botSkill)}
                          onChange={e => {
                            const v = e.target.value;
                            const next: SkillLevel = (v === 'adaptive' || v === 'sacrifice' || v === 'heaven') ? v : (Number(v) as SkillLevel);
                            setBotSkill(next);
                            try { window.localStorage.setItem('pion-bot-level', String(next)); } catch {}
                            botTrackerRef.current?.reset();
                          }}
                        >
                          <option value="0">Santai · Level 1</option>
                          <option value="5">Menengah · Level 2</option>
                          <option value="12">Menantang · Level 3</option>
                          <option value="20">Maksimal · Level 4</option>
                          <option value="adaptive">Adaptif · seperti manusia</option>
                          <option value="sacrifice">Sacrifice · sering blunder</option>
                          <option value="heaven">Heaven · semua engine</option>
                        </select>
                      </div>
                    )}

                    <details className="more">
                      <summary>Mode dan keseimbangan</summary>
                      <div className="setting" style={{ marginTop: 8 }}>
                        <label htmlFor="sidePlayMode">Mode</label>
                        <select
                          id="sidePlayMode"
                          disabled={analyzing}
                          value={playMode}
                          onChange={e => {
                            const next = e.target.value as PlayMode;
                            gameTokenRef.current++;
                            coachRef.current?.clear();
                            setBusy(false);
                            setPlayMode(next);
                            if (next === 'bot') {
                              setHuman(gameRef.current.turn());
                              setOrientation(gameRef.current.turn());
                            }
                            setTimeout(() => playBot(), 0);
                          }}
                        >
                          <option value="bot">Lawan bot</option>
                          <option value="manual">Kontrol penuh · dua warna</option>
                        </select>
                      </div>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={favorBottom}
                          onChange={e => {
                            setFavorBottom(e.target.checked);
                            sidePolicyRevRef.current++;
                            try { window.localStorage.setItem('pion-favor-bottom', String(e.target.checked)); } catch {}
                            setTimeout(() => refreshHint(), 0);
                          }}
                        />
                        Utamakan warna di bawah
                      </label>
                    </details>
                  </div>

                  <div className="moves-heading">
                    <h2>Catatan langkah</h2>
                    <span>{moves.length} langkah</span>
                  </div>
                  <div className="moves-table">
                    <div ref={movesBodyRef} className="moves-body">
                      {moveRows.length === 0 ? (
                        <div className="empty-moves">
                          <p>Belum ada langkah.</p>
                          <small>Gerakkan bidakmu untuk memulai.</small>
                        </div>
                      ) : (
                        moveRows.map(r => (
                          <div key={r.num} className="move-row">
                            <span className="move-number">{r.num}.</span>
                            {r.white ? (
                              <button
                                type="button"
                                className={`move-cell${position === r.white.index + 1 ? ' active' : ''}${brilliantSetRef.current.has(moveKey(r.white.move, r.white.index)) ? ' brilliant' : ''}`}
                                onClick={() => { setPosition(r.white!.index + 1); setSelected(null); }}
                              >
                                {r.white.move.san}
                              </button>
                            ) : <span />}
                            {r.black ? (
                              <button
                                type="button"
                                className={`move-cell${position === r.black.index + 1 ? ' active' : ''}${brilliantSetRef.current.has(moveKey(r.black.move, r.black.index)) ? ' brilliant' : ''}`}
                                onClick={() => { setPosition(r.black!.index + 1); setSelected(null); }}
                              >
                                {r.black.move.san}
                              </button>
                            ) : <span />}
                          </div>
                        ))
                      )}
                    </div>
                    <div className="history-controls">
                      <button type="button" aria-label="Posisi awal" disabled={position === 0} onClick={() => { setPosition(0); setSelected(null); }}>|‹</button>
                      <button type="button" aria-label="Langkah sebelumnya" disabled={position === 0} onClick={() => { setPosition(p => Math.max(0, p - 1)); setSelected(null); }}>‹</button>
                      <span>{position === 0 ? 'Posisi awal' : `${position} / ${moves.length}`}</span>
                      <button type="button" aria-label="Langkah berikutnya" disabled={position === moves.length} onClick={() => { setPosition(p => Math.min(moves.length, p + 1)); setSelected(null); }}>›</button>
                      <button type="button" aria-label="Posisi terkini" disabled={position === moves.length} onClick={() => { setPosition(moves.length); setSelected(null); }}>›|</button>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="primary wide"
                    disabled={busy || analyzing || !engineReady || !moves.length}
                    onClick={() => {
                      if (analysis) setActiveTab('review');
                      else if (ended || gameRef.current.isGameOver()) analyzeGame();
                      else setModal('end');
                    }}
                  >
                    {analysis ? 'Lihat laporan analisis' : ended ? 'Analisis permainan' : 'Akhiri & analisis'}
                  </button>
                </section>
              ) : (
                <section className="panel-scroll">
                  {!analysis && !analyzing ? (
                    <div className="review-intro">
                      <h2>Belum ada analisis</h2>
                      <p>Selesaikan permainan atau akhiri sesi latihan untuk mendapat evaluasi engine per langkah.</p>
                      <button type="button" className="secondary" disabled={busy || !engineReady || !moves.length} onClick={analyzeGame}>
                        Analisis permainan
                      </button>
                    </div>
                  ) : (
                    <div>
                      <div className="review-top">
                        <h2>{resultTitle()}</h2>
                        <p aria-live="polite">{analysisStatus}</p>
                      </div>
                      <div className="progress-track">
                        <div style={{ width: `${analysisProgress}%` }} />
                      </div>
                      <div className="accuracy-cards">
                        <div>
                          <span>{playMode === 'manual' ? 'Putih' : (session?.user.username || 'Kamu')}</span>
                          <strong>{meanAcc(playMode === 'manual' ? 'w' : human)}</strong>
                          <small>Estimasi akurasi</small>
                        </div>
                        <div>
                          <span>{playMode === 'manual' ? 'Hitam' : engineLabel}</span>
                          <strong>{meanAcc(playMode === 'manual' ? 'b' : (human === 'w' ? 'b' : 'w'))}</strong>
                          <small>Estimasi akurasi</small>
                        </div>
                      </div>

                      <div className="chart-heading">
                        <h3>Alur permainan</h3>
                        <small>Keunggulan putih ↑</small>
                      </div>
                      <svg className="eval-chart" viewBox="0 0 360 90" role="img" aria-label="Grafik evaluasi permainan">
                        <path d="M0 45H360" stroke="#3b5f63" strokeDasharray="3 4" />
                        {evalChartPath && <path d={evalChartPath} fill="none" stroke="#8fd0c4" strokeWidth="2" strokeLinejoin="round" />}
                      </svg>

                      <div className="move-review">
                        {currentReviewDetail && currentReviewMove ? (
                          <>
                            <strong>
                              {currentReviewMove.san} · {coreRef.current?.quality(currentReviewDetail.loss, currentReviewDetail.brilliant).label}
                            </strong>
                            <p>
                              Evaluasi {coreRef.current?.displayScore(evaluations[position]?.white ?? 0)} · Akurasi {currentReviewDetail.accuracy.toFixed(1)}%
                            </p>
                            <small>
                              Langkah {currentReviewMove.color === 'w' ? 'putih' : 'hitam'}
                              {currentReviewDetail.bestmove ? ` · Saran terbaik: ${currentReviewDetail.bestmove}` : ''}
                            </small>
                          </>
                        ) : (
                          <p>Pilih langkah di bawah untuk melihat ulasannya.</p>
                        )}
                      </div>

                      {analysis && (
                        <div className="review-moves">
                          {moves.map((m, i) => {
                            const d = analysis.details[i];
                            const q = coreRef.current?.quality(d.loss, d.brilliant);
                            return (
                              <button
                                key={i}
                                type="button"
                                className={`${q?.className || ''}${position === i + 1 ? ' active' : ''}`}
                                onClick={() => setPosition(i + 1)}
                              >
                                {m.before.split(' ')[5]}{m.color === 'w' ? '.' : '…'} {m.san}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </section>
              )}

              <div className="panel-bottom">
                <button type="button" className="text-btn" onClick={handleExportCurrentPgn}>Ekspor PGN</button>
                <button type="button" className="text-btn" disabled={busy || analyzing} onClick={() => setModal('import')}>Impor posisi</button>
                <button type="button" className="text-btn" onClick={() => setModal('about')}>Tentang</button>
              </div>
            </aside>
          </div>
        </main>
      )}

      {/* Persistent YouTube + Local Audio Music Player across Auth -> Home -> Play */}
      <MusicPlayer open={musicOpen} onClose={() => setMusicOpen(false)} onPlayingChange={setMusicPlaying} />

      {/* Modals */}
      {modal === 'settings' && (
        <SettingsModal
          engines={enginesMap}
          currentEngine={engineId}
          engineStatus={engineStatus}
          engineLocked={busy || analyzing}
          boardView={boardView}
          settings={settingsRef.current}
          versionLabel="Versi 2.0.6"
          updateStatus={updateStatus}
          hasTauri={Boolean(getTauriInvoke())}
          onSelectEngine={chooseEngine}
          onBoardView={v => { setBoardView(v); try { window.localStorage.setItem('pion-board-view', v); } catch {} }}
          onToggleSetting={(k, v) => { settingsRef.current?.set(k, v); forceRefresh(); }}
          onVolume={v => { settingsRef.current?.set('volume', v); forceRefresh(); soundRef.current?.playMove(); }}
          onTestBrilliant={() => {
            if (settingsRef.current && !settingsRef.current.sound) {
              settingsRef.current.set('sound', true);
              forceRefresh();
            }
            soundRef.current?.playBrilliant();
          }}
          onForgetLessons={() => { experienceRef.current?.clear(); forceRefresh(); }}
          onForgetLines={() => { coachRef.current?.lineMemory.played.clear(); coachRef.current?.lineMemory.save(); }}
          onCheckUpdate={() => {
            const inv = getTauriInvoke();
            if (!inv) return;
            setUpdateStatus('Memeriksa pembaruan…');
            inv('check_update').then(res => setUpdateStatus(res ? 'Pembaruan baru tersedia.' : 'Ini sudah versi terbaru.')).catch(() => setUpdateStatus('Gagal memeriksa pembaruan.'));
          }}
          onOpenGamesFolder={() => { getTauriInvoke()?.('open_games').catch(() => {}); }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'new' && (
        <NewGameModal initial={launchConfig} onStart={startNewGame} onClose={() => setModal(null)} />
      )}

      {modal === 'import' && (
        <ImportModal onImport={handleImportPosition} onClose={() => setModal(null)} />
      )}

      {modal === 'history' && (
        <HistoryModal
          games={mergedRecentGames}
          onOpenGame={handleOpenEarlierGame}
          onExportAll={handleExportAllPgn}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'end' && (
        <Modal title="Akhiri sesi latihan?" onClose={() => setModal(null)}>
          <p className="setting-note">Permainan akan dihentikan. Engine akan meninjau langkah kedua pemain dan menghitung estimasi akurasinya.</p>
          <div className="dialog-actions">
            <button type="button" className="secondary" onClick={() => setModal(null)}>Lanjut bermain</button>
            <button type="button" className="primary" onClick={() => { setModal(null); analyzeGame(); }}>Akhiri &amp; analisis</button>
          </div>
        </Modal>
      )}

      {modal === 'help' && <HelpModal onClose={() => setModal(null)} />}
      {modal === 'about' && <AboutModal onClose={() => setModal(null)} />}
      {pendingPromo && (
        <PromotionModal
          color={gameRef.current.turn()}
          onPick={piece => {
            const p = pendingPromo;
            setPendingPromo(null);
            makeHumanMove({ from: p.from, to: p.to, promotion: piece });
          }}
        />
      )}
    </>
  );
}
