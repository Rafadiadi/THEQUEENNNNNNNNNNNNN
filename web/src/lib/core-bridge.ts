// Typed runtime bridge into Crescendo's battle-tested engine, coach, learning,
// and Three.js 3D board ES modules served from /core/*.js (kept outside Webpack
// bundling so 36 MB Nakamura archive, 237 MB game-corpus, and 5 WASM engines
// load natively with near-zero Next.js build time).
import type { EngineId, SkillLevel } from './types';

export interface EngineMeta {
  label: string;
  note?: string;
  about?: string;
  mb: number;
}

export interface CoreModules {
  PlayEngine: new (name: EngineId) => CorePlayEngine;
  LiveCoach: new (engine: CorePlayEngine, onChange: () => void, opts?: Record<string, unknown>) => CoreLiveCoach;
  ENGINES: Record<EngineId, EngineMeta>;
  knownEngine: (name: string | null | undefined) => EngineId;
  drawReason: (game: unknown) => { title: string; explanation: string } | null;
  whiteScore: (result: unknown, turn: 'w' | 'b') => number;
  moveAccuracy: (before: number, after: number, color: 'w' | 'b') => { accuracy: number; loss: number };
  quality: (loss: number, brilliant?: boolean) => { className: string; label: string };
  displayScore: (white: number) => string;
  MistakeTracker: new () => { reset(): void };
  chooseHumanMove: (fen: string, result: unknown, opts: Record<string, unknown>) => { uci?: string };
  chooseWorstMove: (fen: string, result: unknown) => { uci?: string };
  getLevelProfile: (skill: SkillLevel) => { engineSkill?: number; time: number; depth: number; multiPV: number };
  parseSkill: (val: unknown, fallback: SkillLevel) => SkillLevel;
  resolveAdaptiveSkill: (fen: string, opts: Record<string, unknown>) => SkillLevel;
  isWeakenedSide: (turn: 'w' | 'b', orientation: 'w' | 'b', opts: Record<string, unknown>) => boolean;
  weakSideSearch: (profile: unknown) => Record<string, unknown>;
  adaptiveSearch: (profile: unknown, multiPV: number, opts: Record<string, unknown>) => Record<string, unknown>;
  practicalCandidates: (fen: string, result: unknown, opts: Record<string, unknown>) => unknown;
  chooseAdaptiveMove: (fen: string, result: unknown, opts: Record<string, unknown>) => { uci?: string };
  gameCorpus: { lookup: (fen: string) => Promise<unknown> };
  SacrificeJudge: new (engine: CorePlayEngine) => { confirm: (fen: string, uci: string, ctx: Record<string, unknown>) => Promise<boolean> };
  isBrilliant: (minDrop: number, before: number, after: number) => boolean;
  sacrificeFinder: (fen: string) => (uci: string) => number;
  chooseTal: (fen: string, result: unknown, opts: Record<string, unknown>) => unknown;
  talHistory: (fen: string) => Promise<unknown[]>;
  LineMemory: new (storage: Storage | null) => { played: Map<string, number>; save(): void; seed(games: unknown[]): void };
  Settings: new (storage: Storage | null) => CoreSettings;
  Experience: new (storage: Storage | null) => CoreExperience;
  turnsFromReview: (played: unknown[], evals: unknown[], color: 'w' | 'b') => unknown[];
  buildPgn: (game: unknown, opts: Record<string, unknown>) => string;
  fileName: (opts: Record<string, unknown>) => string;
  resultOf: (game: unknown) => string;
  createBoard3d: (host: HTMLElement, opts: Record<string, unknown>) => CoreBoard3d;
}

export interface CorePlayEngine {
  name: EngineId;
  ready: boolean;
  onCrew: (size: number) => void;
  use(name: EngineId): void;
  init(onProgress?: (percent: number) => void): Promise<void>;
  search(fen: string, opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  council(fen: string, ctx?: Record<string, unknown>): Promise<{ uci?: string; cp?: number; mate?: number | null; depth?: number; reason?: string; council?: number }>;
  turn(opts: Record<string, unknown>): CorePlayEngine;
  forget(): void;
}

export interface CoreCoachState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  fen?: string;
  skill?: SkillLevel;
  effectiveSkill?: SkillLevel;
  style?: string;
  orientation?: 'w' | 'b';
  favorBottom?: boolean;
  weakened?: boolean;
  move?: { from: string; to: string; san: string; piece: string; promotion?: string };
  white?: number;
  depth?: number;
  reason?: string;
  brilliant?: boolean;
  phase?: 'opening' | 'middlegame' | 'endgame' | null;
  adapted?: { rival: number; mood: 'up' | 'down' | 'even' } | null;
  engine?: EngineId;
  council?: number;
  corpus?: { status: string } | null;
  message?: string;
}

export interface CoreLiveCoach {
  state: CoreCoachState;
  pace: { turns(moves: string[], fens: string[], color: 'w' | 'b'): Array<{ ply: number; played: string; fen: string; color: string }> };
  lineMemory: { played: Map<string, number>; save(): void };
  clear(): void;
  resetTracker(): void;
  update(fen: string, opts: Record<string, unknown>): Promise<void>;
}

export interface CoreSettings {
  sound: boolean;
  volume: number;
  showMoves: boolean;
  autoQueen: boolean;
  celebrate: boolean;
  learn: boolean;
  savePgn: boolean;
  autoUpdate: boolean;
  set(name: string, value: unknown): void;
  reset(): void;
}

export interface CoreExperienceGame {
  id: string;
  date: string;
  title: string;
  result: number | null;
  color: 'w' | 'b';
  pgn: string;
  accuracy?: number;
}

export interface CoreExperience {
  games: CoreExperienceGame[];
  learn(entry: Record<string, unknown>): void;
  clear(): void;
  phases?: () => Array<{ name: string; label: string; accuracy: number | null; count: number; note?: string }>;
}

export interface CoreBoard3d {
  canvas: HTMLCanvasElement;
  nameplate(label: string): void;
  update(state: Record<string, unknown>): void;
  squareAt(x: number, y: number): string | null;
  dragTo(from: string, x: number, y: number): void;
  endDrag(): void;
  focus(square: string | null): void;
  celebrate(square: string): void;
  dispose(): void;
}

let cachedPromise: Promise<CoreModules> | null = null;

async function runtimeImport(path: string): Promise<Record<string, unknown>> {
  return (await import(/* webpackIgnore: true */ path)) as Record<string, unknown>;
}

export function loadCoreModules(): Promise<CoreModules> {
  if (cachedPromise) return cachedPromise;
  cachedPromise = (async () => {
    const [
      autoEngine,
      hints,
      engines,
      draw,
      analysis,
      humanize,
      sidePolicy,
      practical,
      adaptiveChoice,
      corpus,
      sacrifice,
      tal,
      lineMemory,
      settings,
      experience,
      games,
      board3d,
    ] = await Promise.all([
      runtimeImport('/core/auto-engine.js'),
      runtimeImport('/core/hints.js'),
      runtimeImport('/core/engines.js'),
      runtimeImport('/core/draw-reason.js'),
      runtimeImport('/core/analysis.js'),
      runtimeImport('/core/humanize.js'),
      runtimeImport('/core/side-policy.js'),
      runtimeImport('/core/practical-play.js'),
      runtimeImport('/core/adaptive-choice.js'),
      runtimeImport('/core/game-corpus.js'),
      runtimeImport('/core/sacrifice.js'),
      runtimeImport('/core/tal.js'),
      runtimeImport('/core/line-memory.js'),
      runtimeImport('/core/settings.js'),
      runtimeImport('/core/experience.js'),
      runtimeImport('/core/games.js'),
      runtimeImport('/core/board3d.js'),
    ]);

    return {
      PlayEngine: autoEngine.PlayEngine,
      LiveCoach: hints.LiveCoach,
      ENGINES: engines.ENGINES,
      knownEngine: engines.knownEngine,
      drawReason: draw.drawReason,
      whiteScore: analysis.whiteScore,
      moveAccuracy: analysis.moveAccuracy,
      quality: analysis.quality,
      displayScore: analysis.displayScore,
      MistakeTracker: humanize.MistakeTracker,
      chooseHumanMove: humanize.chooseHumanMove,
      chooseWorstMove: humanize.chooseWorstMove,
      getLevelProfile: humanize.getLevelProfile,
      parseSkill: humanize.parseSkill,
      resolveAdaptiveSkill: humanize.resolveAdaptiveSkill,
      isWeakenedSide: sidePolicy.isWeakenedSide,
      weakSideSearch: sidePolicy.weakSideSearch,
      adaptiveSearch: practical.adaptiveSearch,
      practicalCandidates: practical.practicalCandidates,
      chooseAdaptiveMove: adaptiveChoice.chooseAdaptiveMove,
      gameCorpus: corpus.gameCorpus,
      SacrificeJudge: sacrifice.SacrificeJudge,
      isBrilliant: sacrifice.isBrilliant,
      sacrificeFinder: sacrifice.sacrificeFinder,
      chooseTal: tal.chooseTal,
      talHistory: tal.talHistory,
      LineMemory: lineMemory.LineMemory,
      Settings: settings.Settings,
      Experience: experience.Experience,
      turnsFromReview: experience.turnsFromReview,
      buildPgn: games.buildPgn,
      fileName: games.fileName,
      resultOf: games.resultOf,
      createBoard3d: board3d.createBoard3d,
    } as CoreModules;
  })();
  return cachedPromise;
}
