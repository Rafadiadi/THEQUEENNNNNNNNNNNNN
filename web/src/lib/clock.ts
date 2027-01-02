import type { ClockSnapshot, Color, TimeControl } from './types';

export interface TimePreset {
  id: string;
  category: string;
  label: string;
  detail: string;
  minutes: number;
  increment: number;
}

export const TIME_PRESETS: TimePreset[] = [
  { id: 'none', category: 'Santai', label: 'Tanpa waktu', detail: 'Bebas tanpa jam', minutes: 0, increment: 0 },
  { id: '1+0', category: 'Bullet', label: '1 + 0', detail: '1 menit', minutes: 1, increment: 0 },
  { id: '2+1', category: 'Bullet', label: '2 + 1', detail: '2 menit, +1 dtk', minutes: 2, increment: 1 },
  { id: '3+0', category: 'Blitz', label: '3 + 0', detail: '3 menit', minutes: 3, increment: 0 },
  { id: '3+2', category: 'Blitz', label: '3 + 2', detail: '3 menit, +2 dtk', minutes: 3, increment: 2 },
  { id: '5+0', category: 'Blitz', label: '5 + 0', detail: '5 menit', minutes: 5, increment: 0 },
  { id: '10+0', category: 'Rapid', label: '10 + 0', detail: '10 menit', minutes: 10, increment: 0 },
  { id: '15+10', category: 'Rapid', label: '15 + 10', detail: '15 menit, +10 dtk', minutes: 15, increment: 10 },
  { id: '30+0', category: 'Klasik', label: '30 + 0', detail: '30 menit', minutes: 30, increment: 0 },
];

export function normalizeTimeControl(input?: Partial<TimeControl> | null): TimeControl {
  if (!input || input.mode === 'none' || input.id === 'none') {
    return { mode: 'none', id: 'none', minutes: 0, increment: 0, label: 'Tanpa waktu' };
  }
  const preset = TIME_PRESETS.find(item => item.id === input.id);
  if (preset && input.mode !== 'custom') {
    return {
      mode: 'timed',
      id: preset.id,
      minutes: preset.minutes,
      increment: preset.increment,
      label: `${preset.category} ${preset.label}`,
    };
  }
  const minutes = Math.max(1, Math.min(180, Math.round(Number(input.minutes) || 10)));
  const increment = Math.max(0, Math.min(60, Math.round(Number(input.increment) || 0)));
  return {
    mode: 'custom',
    id: `custom-${minutes}+${increment}`,
    minutes,
    increment,
    label: `Custom ${minutes} + ${increment}`,
  };
}

export function formatClock(ms: number): string {
  const clamped = Math.max(0, Math.ceil(ms / 100) * 100);
  const totalSeconds = Math.floor(clamped / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (clamped < 20000) {
    const tenths = Math.floor((clamped % 1000) / 100);
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${tenths}`;
  }
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export class ChessClock {
  private onTick: (snap: ClockSnapshot) => void;
  private onFlag: (loser: Color) => void;
  private now: () => number;
  private timer: ReturnType<typeof setInterval> | null = null;
  control: TimeControl = normalizeTimeControl({ mode: 'none' });
  remaining: Record<Color, number> = { w: 0, b: 0 };
  incrementMs = 0;
  active: Color | null = null;
  running = false;
  flagged: Color | null = null;
  private lastStamp: number | null = null;

  constructor({
    onTick = () => {},
    onFlag = () => {},
    now = () => Date.now(),
  }: {
    onTick?: (snap: ClockSnapshot) => void;
    onFlag?: (loser: Color) => void;
    now?: () => number;
  } = {}) {
    this.onTick = onTick;
    this.onFlag = onFlag;
    this.now = now;
  }

  get enabled(): boolean {
    return this.control.mode !== 'none';
  }

  reset(control?: Partial<TimeControl> | null): void {
    this.stopTimer();
    this.control = normalizeTimeControl(control);
    const initialMs = this.control.minutes * 60 * 1000;
    this.remaining = { w: initialMs, b: initialMs };
    this.incrementMs = this.control.increment * 1000;
    this.active = null;
    this.running = false;
    this.flagged = null;
    this.lastStamp = null;
    this.onTick(this.snapshot());
  }

  start(color: Color): void {
    if (!this.enabled || this.flagged) return;
    this.active = color;
    this.running = true;
    this.lastStamp = this.now();
    this.startTimer();
    this.onTick(this.snapshot());
  }

  onMove(movedColor: Color, nextColor: Color): void {
    if (!this.enabled || this.flagged) return;
    if (this.running && this.active === movedColor) {
      this.syncElapsed();
      if (this.flagged) return;
    }
    if (this.incrementMs > 0) {
      this.remaining[movedColor] += this.incrementMs;
    }
    this.active = nextColor;
    this.running = true;
    this.lastStamp = this.now();
    this.startTimer();
    this.onTick(this.snapshot());
  }

  pause(): void {
    if (this.running) this.syncElapsed();
    this.running = false;
    this.lastStamp = null;
    this.stopTimer();
    this.onTick(this.snapshot());
  }

  resume(color: Color | null = this.active): void {
    if (!this.enabled || this.flagged || !color) return;
    this.active = color;
    this.running = true;
    this.lastStamp = this.now();
    this.startTimer();
    this.onTick(this.snapshot());
  }

  private syncElapsed(): void {
    if (!this.running || !this.active || this.lastStamp == null) return;
    const current = this.now();
    const elapsed = Math.max(0, current - this.lastStamp);
    this.lastStamp = current;
    this.remaining[this.active] = Math.max(0, this.remaining[this.active] - elapsed);
    if (this.remaining[this.active] <= 0) {
      const loser = this.active;
      this.flagged = loser;
      this.running = false;
      this.stopTimer();
      this.onTick(this.snapshot());
      this.onFlag(loser);
    }
  }

  tick(): void {
    if (!this.running) return;
    this.syncElapsed();
    if (!this.flagged) this.onTick(this.snapshot());
  }

  private startTimer(): void {
    this.stopTimer();
    this.timer = setInterval(() => this.tick(), 100);
  }

  stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  snapshot(): ClockSnapshot {
    return {
      control: { ...this.control },
      remaining: { w: this.remaining.w, b: this.remaining.b },
      active: this.active,
      running: this.running,
      flagged: this.flagged,
    };
  }

  restore(saved?: ClockSnapshot | null): void {
    this.stopTimer();
    if (!saved || !saved.control || saved.control.mode === 'none') {
      this.reset({ mode: 'none' });
      return;
    }
    this.control = normalizeTimeControl(saved.control);
    const fallbackMs = this.control.minutes * 60 * 1000;
    this.remaining = {
      w: Number.isFinite(saved.remaining?.w) ? Math.max(0, saved.remaining.w) : fallbackMs,
      b: Number.isFinite(saved.remaining?.b) ? Math.max(0, saved.remaining.b) : fallbackMs,
    };
    this.incrementMs = this.control.increment * 1000;
    this.active = saved.active === 'w' || saved.active === 'b' ? saved.active : null;
    this.flagged = saved.flagged === 'w' || saved.flagged === 'b' ? saved.flagged : null;
    this.running = false;
    this.lastStamp = null;
    this.onTick(this.snapshot());
  }
}
