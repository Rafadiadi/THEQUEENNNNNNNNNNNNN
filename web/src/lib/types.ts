export type EngineId = 'auto' | 'reckless' | 'stockfish' | 'plentychess' | 'obsidian' | 'lc0';
export type SkillLevel = 0 | 5 | 12 | 20 | 'adaptive' | 'sacrifice' | 'heaven';
export type HintStyle = 'counterattack' | 'nakamura' | 'petrosian' | 'tal' | 'objective' | 'sabotage-top';
export type PlayMode = 'bot' | 'manual';
export type Color = 'w' | 'b';
export type BoardViewMode = '3d' | '2d';
export type AppView = 'auth' | 'home' | 'play';

export interface TimeControl {
  mode: 'none' | 'timed' | 'custom';
  id: string;
  minutes: number;
  increment: number;
  label: string;
}

export interface ClockSnapshot {
  control: TimeControl;
  remaining: Record<Color, number>;
  active: Color | null;
  running: boolean;
  flagged: Color | null;
}

export interface AuthUser {
  id: string;
  username: string;
  email: string | null;
}

export interface AuthSession {
  mode: 'guest' | 'supabase';
  user: AuthUser;
  updatedAt?: number;
}

export interface RecentGameItem {
  id: string;
  date: string;
  title: string;
  result: string;
  color: Color;
  pgn: string;
  timeControl?: string;
  accuracy?: number | null;
  source: 'local' | 'cloud';
}

export interface MusicTrack {
  id: string;
  kind: 'youtube' | 'local';
  title: string;
  videoId?: string | null;
  listId?: string | null;
  url?: string | null;
}

export interface GameLaunchConfig {
  playMode: PlayMode;
  timeControl: TimeControl;
  engine: EngineId;
  color: Color | 'random';
  botSkill: SkillLevel;
  hintSkill: SkillLevel;
  hintStyle: HintStyle;
}

export const LEVELS: Record<string, [string, number]> = {
  '0': ['Santai', 1],
  '5': ['Menengah', 2],
  '12': ['Menantang', 3],
  '20': ['Maksimal', 4],
  adaptive: ['Adaptif', 5],
  sacrifice: ['Sacrifice', 6],
  heaven: ['Heaven', 7],
};

export const PIECE_NAMES: Record<string, string> = {
  p: 'pion',
  n: 'kuda',
  b: 'gajah',
  r: 'benteng',
  q: 'menteri',
  k: 'raja',
};
