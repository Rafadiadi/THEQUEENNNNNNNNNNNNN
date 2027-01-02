// Procedural Web Audio engine for realistic wooden chess acoustics and
// sub-bass hall-reverb "BRILLIANT!" celebration without external MP3 assets.

export interface SoundConfig {
  sound: boolean;
  volume: number;
}

export interface MoveAudioInfo {
  san?: string;
  captured?: string;
  promotion?: string;
}

export class SoundEngine {
  private getSettings: () => SoundConfig;
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private reverbBuffer: AudioBuffer | null = null;

  constructor(getSettings: () => SoundConfig = () => ({ sound: true, volume: 0.5 })) {
    this.getSettings = getSettings;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 0.25);
      this.reverbBuffer = this.createHallImpulse(this.ctx, 2.8, 2.5);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private enabled(): boolean {
    const cfg = this.getSettings();
    return Boolean(cfg?.sound) && (cfg?.volume ?? 0.5) > 0;
  }

  private level(): number {
    const v = Number(this.getSettings()?.volume ?? 0.5);
    return Math.max(0.05, Math.min(1, Number.isFinite(v) ? v : 0.5));
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  private createHallImpulse(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    return buffer;
  }

  private woodTap(
    ctx: AudioContext,
    delay = 0,
    { gain = 0.58, pitch = 1, heavy = false }: { gain?: number; pitch?: number; heavy?: boolean } = {},
  ): void {
    const at = ctx.currentTime + delay;
    const vol = gain * this.level();
    const jitter = 0.96 + Math.random() * 0.08;

    // 1. Hollow wooden chessboard body thock
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'triangle';
    const baseFreq = (heavy ? 124 : 172) * pitch * jitter;
    body.frequency.setValueAtTime(baseFreq * 1.48, at);
    body.frequency.exponentialRampToValueAtTime(baseFreq * 0.56, at + (heavy ? 0.088 : 0.056));
    bodyGain.gain.setValueAtTime(0.0001, at);
    bodyGain.gain.linearRampToValueAtTime(vol * (heavy ? 0.88 : 0.65), at + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, at + (heavy ? 0.115 : 0.074));
    body.connect(bodyGain);
    bodyGain.connect(ctx.destination);
    body.start(at);
    body.stop(at + (heavy ? 0.125 : 0.082));

    // 2. Bandpass-filtered wood impact transient
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime((heavy ? 1180 : 900) * pitch * jitter, at);
      filter.Q.setValueAtTime(heavy ? 1.7 : 2.6, at);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, at);
      nGain.gain.linearRampToValueAtTime(vol * (heavy ? 0.96 : 0.68), at + 0.002);
      nGain.gain.exponentialRampToValueAtTime(0.0001, at + (heavy ? 0.05 : 0.03));
      src.connect(filter);
      filter.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(at);
      src.stop(at + 0.062);
    }

    // 3. Subtle wooden knock overtone
    const knock = ctx.createOscillator();
    const kGain = ctx.createGain();
    knock.type = 'sine';
    knock.frequency.setValueAtTime((heavy ? 305 : 410) * pitch * jitter, at);
    knock.frequency.exponentialRampToValueAtTime((heavy ? 145 : 210) * pitch, at + 0.036);
    kGain.gain.setValueAtTime(0.0001, at);
    kGain.gain.linearRampToValueAtTime(vol * 0.28, at + 0.003);
    kGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.042);
    knock.connect(kGain);
    kGain.connect(ctx.destination);
    knock.start(at);
    knock.stop(at + 0.048);
  }

  playMove(move: MoveAudioInfo | null = null): void {
    if (!this.enabled()) return;
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const san = move?.san || '';
      const isCastle = san.startsWith('O-O');
      const isCapture = Boolean(move?.captured);
      const isCheck = san.includes('+') || san.includes('#');
      const isPromotion = Boolean(move?.promotion);

      if (isCastle) {
        this.woodTap(ctx, 0, { gain: 0.64, pitch: 1.0 });
        this.woodTap(ctx, 0.09, { gain: 0.56, pitch: 0.91 });
      } else if (isCapture) {
        // Piece-on-piece wooden clack followed by heavy board landing thud
        this.woodTap(ctx, 0, { gain: 0.62, pitch: 1.34, heavy: false });
        this.woodTap(ctx, 0.026, { gain: 0.88, pitch: 0.82, heavy: true });
      } else {
        this.woodTap(ctx, 0, { gain: 0.66, pitch: 1.0, heavy: false });
      }

      if (isPromotion) {
        const at = ctx.currentTime + 0.05;
        const vol = 0.24 * this.level();
        [523.25, 659.25, 783.99].forEach((freq, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, at + i * 0.045);
          gain.gain.setValueAtTime(0.0001, at + i * 0.045);
          gain.gain.linearRampToValueAtTime(vol, at + i * 0.045 + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + i * 0.045 + 0.26);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(at + i * 0.045);
          osc.stop(at + i * 0.045 + 0.28);
        });
      }

      if (isCheck) {
        const at = ctx.currentTime + 0.035;
        const vol = 0.28 * this.level();
        const ping = ctx.createOscillator();
        const pGain = ctx.createGain();
        ping.type = 'sine';
        ping.frequency.setValueAtTime(san.includes('#') ? 880 : 740, at);
        ping.frequency.exponentialRampToValueAtTime(san.includes('#') ? 587 : 620, at + 0.16);
        pGain.gain.setValueAtTime(0.0001, at);
        pGain.gain.linearRampToValueAtTime(vol, at + 0.008);
        pGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.19);
        ping.connect(pGain);
        pGain.connect(ctx.destination);
        ping.start(at);
        ping.stop(at + 0.2);
      }
    } catch {}
  }

  playClockTick(): void {
    if (!this.enabled()) return;
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      this.woodTap(ctx, 0, { gain: 0.25, pitch: 1.78, heavy: false });
    } catch {}
  }

  // Huge sub-bass drop + cathedral hall reverb + dramatic "BRILLIANT!" vocal call.
  playBrilliant(): void {
    if (!this.enabled()) return;
    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const at = ctx.currentTime;
      const vol = this.level();

      const dry = ctx.createGain();
      dry.gain.value = 0.88;
      dry.connect(ctx.destination);

      let wetInput: AudioNode = dry;
      if (typeof ctx.createConvolver === 'function' && this.reverbBuffer) {
        const convolver = ctx.createConvolver();
        convolver.buffer = this.reverbBuffer;
        const wet = ctx.createGain();
        wet.gain.value = 0.78;
        convolver.connect(wet);
        wet.connect(ctx.destination);
        wetInput = convolver;
      }

      // 1. Massive Sub-Bass Impact Drop (98 Hz -> 34 Hz)
      const sub = ctx.createOscillator();
      const subGain = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(98, at);
      sub.frequency.exponentialRampToValueAtTime(36, at + 0.75);
      sub.frequency.exponentialRampToValueAtTime(29, at + 2.2);
      subGain.gain.setValueAtTime(0.0001, at);
      subGain.gain.linearRampToValueAtTime(0.98 * vol, at + 0.024);
      subGain.gain.exponentialRampToValueAtTime(0.44 * vol, at + 0.72);
      subGain.gain.exponentialRampToValueAtTime(0.0001, at + 2.45);
      sub.connect(subGain);
      subGain.connect(dry);
      subGain.connect(wetInput);
      sub.start(at);
      sub.stop(at + 2.55);

      // 2. Low-Passed Sawtooth Bass Punch for deep rumble
      const punch = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const pGain = ctx.createGain();
      punch.type = 'sawtooth';
      punch.frequency.setValueAtTime(112, at);
      punch.frequency.exponentialRampToValueAtTime(46, at + 0.58);
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(360, at);
      lp.frequency.exponentialRampToValueAtTime(105, at + 0.85);
      pGain.gain.setValueAtTime(0.0001, at);
      pGain.gain.linearRampToValueAtTime(0.45 * vol, at + 0.015);
      pGain.gain.exponentialRampToValueAtTime(0.0001, at + 1.45);
      punch.connect(lp);
      lp.connect(pGain);
      pGain.connect(dry);
      pGain.connect(wetInput);
      punch.start(at);
      punch.stop(at + 1.55);

      // 3. Resonant Hall Brass/Bell Chord Swell
      [293.66, 440, 587.33, 739.99, 1174.66].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const startAt = at + idx * 0.055;
        osc.type = idx < 2 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, startAt);
        gain.gain.setValueAtTime(0.0001, startAt);
        gain.gain.linearRampToValueAtTime((idx < 2 ? 0.22 : 0.15) * vol, startAt + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 1.95);
        osc.connect(gain);
        gain.connect(dry);
        gain.connect(wetInput);
        osc.start(startAt);
        osc.stop(startAt + 2.05);
      });

      // 4. Deep dramatic "Brilliant!" voice call when SpeechSynthesis is supported
      if (typeof window !== 'undefined' && typeof window.speechSynthesis?.speak === 'function' && typeof window.SpeechSynthesisUtterance === 'function') {
        try {
          window.speechSynthesis.cancel();
          const utter = new window.SpeechSynthesisUtterance('Brilliant!');
          utter.lang = 'en-US';
          utter.rate = 0.74;
          utter.pitch = 0.58;
          utter.volume = Math.min(1, vol);
          window.speechSynthesis.speak(utter);
        } catch {}
      }
    } catch {}
  }
}
