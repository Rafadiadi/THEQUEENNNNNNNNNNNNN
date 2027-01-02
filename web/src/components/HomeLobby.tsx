'use client';

import { useState, type FormEvent } from 'react';
import { TIME_PRESETS, normalizeTimeControl } from '@/lib/clock';
import type { EngineMeta } from '@/lib/core-bridge';
import type {
  AuthSession,
  Color,
  EngineId,
  GameLaunchConfig,
  HintStyle,
  PlayMode,
  RecentGameItem,
  SkillLevel,
  TimeControl,
} from '@/lib/types';

interface HomeLobbyProps {
  session: AuthSession;
  engines: Record<EngineId, EngineMeta>;
  initialConfig: GameLaunchConfig;
  canResume: boolean;
  resumeSummary: string;
  recentGames: RecentGameItem[];
  syncNote: string;
  onStartGame: (config: GameLaunchConfig) => void;
  onResumeGame: () => void;
  onOpenImport: () => void;
  onOpenHistory: () => void;
  onOpenGame: (item: RecentGameItem) => void;
  onGoAuth: () => void;
  onLogout: () => void;
}

const TIMED_PRESETS = TIME_PRESETS.filter(p => p.id !== 'none');

export function HomeLobby({
  session,
  engines,
  initialConfig,
  canResume,
  resumeSummary,
  recentGames,
  syncNote,
  onStartGame,
  onResumeGame,
  onOpenImport,
  onOpenHistory,
  onOpenGame,
  onGoAuth,
  onLogout,
}: HomeLobbyProps) {
  const [playMode, setPlayMode] = useState<PlayMode>(initialConfig.playMode);
  const [timeTab, setTimeTab] = useState<'timed' | 'custom' | 'none'>(initialConfig.timeControl.mode);
  const [presetId, setPresetId] = useState<string>(
    initialConfig.timeControl.mode === 'timed' ? initialConfig.timeControl.id : '10+0',
  );
  const [customMin, setCustomMin] = useState<number>(initialConfig.timeControl.minutes || 10);
  const [customInc, setCustomInc] = useState<number>(initialConfig.timeControl.increment || 5);
  const [engine, setEngine] = useState<EngineId>(initialConfig.engine);
  const [color, setColor] = useState<Color | 'random'>(initialConfig.color);
  const [botSkill, setBotSkill] = useState<SkillLevel>(initialConfig.botSkill);
  const [hintSkill, setHintSkill] = useState<SkillLevel>(initialConfig.hintSkill);
  const [hintStyle, setHintStyle] = useState<HintStyle>(initialConfig.hintStyle);

  const activeTimeControl: TimeControl = timeTab === 'none'
    ? normalizeTimeControl({ mode: 'none' })
    : timeTab === 'timed'
      ? normalizeTimeControl({ mode: 'timed', id: presetId })
      : normalizeTimeControl({ mode: 'custom', minutes: customMin, increment: customInc });

  function parseSkillValue(val: string): SkillLevel {
    if (val === 'adaptive' || val === 'sacrifice' || val === 'heaven') return val;
    const num = Number(val);
    return (num === 0 || num === 5 || num === 12 || num === 20) ? num : 20;
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onStartGame({
      playMode,
      timeControl: activeTimeControl,
      engine,
      color,
      botSkill,
      hintSkill,
      hintStyle,
    });
  }

  const displayName = session.user.username || 'Tamu';
  const initial = displayName.slice(0, 1).toUpperCase();
  const isGuest = session.mode === 'guest';

  return (
    <section className="home-shell" aria-labelledby="homeHeading">
      <div className="home-main">
        <div className="home-head">
          <h1 id="homeHeading">Halo, {displayName}. Siap main partai baru?</h1>
          <p className="home-sub">Atur mode, kontrol waktu, dan gaya latihan sebelum masuk ke papan.</p>
        </div>

        {canResume && (
          <div className="resume-bar">
            <div>
              <strong>Partai sebelumnya masih berjalan</strong>
              <small>{resumeSummary}</small>
            </div>
            <button type="button" className="secondary" onClick={onResumeGame}>
              Lanjutkan partai
            </button>
          </div>
        )}

        <form className="setup-panel" onSubmit={handleSubmit}>
          <div className="setup-group">
            <h2>Mode permainan</h2>
            <div className="mode-switch" role="radiogroup" aria-label="Mode permainan">
              <button
                type="button"
                className={`mode-option${playMode === 'bot' ? ' active' : ''}`}
                aria-pressed={playMode === 'bot'}
                onClick={() => setPlayMode('bot')}
              >
                <strong>Lawan Bot</strong>
                <small>Main melawan engine pilihanmu</small>
              </button>
              <button
                type="button"
                className={`mode-option${playMode === 'manual' ? ' active' : ''}`}
                aria-pressed={playMode === 'manual'}
                onClick={() => setPlayMode('manual')}
              >
                <strong>Kontrol Penuh</strong>
                <small>Gerakkan putih dan hitam sendiri</small>
              </button>
            </div>
          </div>

          <div className="setup-group">
            <div className="setup-group-head">
              <h2>Kontrol waktu</h2>
              <span className="time-summary">{activeTimeControl.label}</span>
            </div>

            <div className="time-tabs" role="tablist" aria-label="Kategori kontrol waktu">
              <button
                type="button"
                role="tab"
                aria-selected={timeTab === 'timed'}
                className={timeTab === 'timed' ? 'active' : ''}
                onClick={() => setTimeTab('timed')}
              >
                Berwaktu
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={timeTab === 'custom'}
                className={timeTab === 'custom' ? 'active' : ''}
                onClick={() => setTimeTab('custom')}
              >
                Custom
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={timeTab === 'none'}
                className={timeTab === 'none' ? 'active' : ''}
                onClick={() => setTimeTab('none')}
              >
                Tanpa waktu
              </button>
            </div>

            {timeTab === 'timed' && (
              <div className="preset-grid">
                {TIMED_PRESETS.map(preset => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`preset-btn${presetId === preset.id ? ' active' : ''}`}
                    aria-pressed={presetId === preset.id}
                    onClick={() => setPresetId(preset.id)}
                  >
                    <strong>{preset.label}</strong>
                    <small>{preset.category}</small>
                  </button>
                ))}
              </div>
            )}

            {timeTab === 'custom' && (
              <div className="custom-time-grid">
                <label htmlFor="customMinutes">
                  <span>Menit per pemain (1 sampai 180)</span>
                  <input
                    id="customMinutes"
                    type="number"
                    min={1}
                    max={180}
                    value={customMin}
                    onChange={e => setCustomMin(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
                  />
                </label>
                <label htmlFor="customIncrement">
                  <span>Tambahan per langkah, detik (0 sampai 60)</span>
                  <input
                    id="customIncrement"
                    type="number"
                    min={0}
                    max={60}
                    value={customInc}
                    onChange={e => setCustomInc(Math.max(0, Math.min(60, Number(e.target.value) || 0)))}
                  />
                </label>
              </div>
            )}

            {timeTab === 'none' && (
              <p className="setup-note">Main bebas tanpa batas jam. Cocok untuk latihan mendalam atau analisis posisi.</p>
            )}
          </div>

          <div className="setup-group">
            <h2>Pengaturan latihan</h2>
            <div className="setup-grid">
              <label htmlFor="homeEngine">
                <span>Engine</span>
                <select id="homeEngine" value={engine} onChange={e => setEngine(e.target.value as EngineId)}>
                  {(Object.entries(engines) as Array<[EngineId, EngineMeta]>).map(([id, meta]) => (
                    <option key={id} value={id}>
                      {meta.label}{meta.note ? ` · ${meta.note}` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label htmlFor="homeColor">
                <span>{playMode === 'manual' ? 'Sudut pandang papan' : 'Main sebagai'}</span>
                <select id="homeColor" value={color} onChange={e => setColor(e.target.value as Color | 'random')}>
                  <option value="w">{playMode === 'manual' ? 'Putih di bawah' : 'Putih · kamu mulai'}</option>
                  <option value="b">{playMode === 'manual' ? 'Hitam di bawah' : 'Hitam · bot mulai'}</option>
                  <option value="random">Acak</option>
                </select>
              </label>

              {playMode === 'bot' && (
                <label htmlFor="homeBotLevel">
                  <span>Level bot</span>
                  <select id="homeBotLevel" value={String(botSkill)} onChange={e => setBotSkill(parseSkillValue(e.target.value))}>
                    <option value="0">Santai · Level 1</option>
                    <option value="5">Menengah · Level 2</option>
                    <option value="12">Menantang · Level 3</option>
                    <option value="20">Maksimal · Level 4</option>
                    <option value="adaptive">Adaptif · seperti manusia</option>
                    <option value="sacrifice">Sacrifice · sering blunder</option>
                    <option value="heaven">Heaven · semua engine</option>
                  </select>
                </label>
              )}

              <label htmlFor="homeHintLevel">
                <span>Level saran</span>
                <select id="homeHintLevel" value={String(hintSkill)} onChange={e => setHintSkill(parseSkillValue(e.target.value))}>
                  <option value="0">Santai · kasual</option>
                  <option value="5">Menengah · seimbang</option>
                  <option value="12">Menantang · tajam</option>
                  <option value="20">Maksimal · terkuat</option>
                  <option value="adaptive">Adaptif · mengikuti lawan</option>
                  <option value="sacrifice">Sacrifice · pengorbanan sehat</option>
                  <option value="heaven">Heaven · semua engine</option>
                </select>
              </label>

              <label htmlFor="homeHintStyle" className="span-2">
                <span>Gaya main saran</span>
                <select
                  id="homeHintStyle"
                  value={hintStyle}
                  disabled={hintSkill === 'heaven'}
                  onChange={e => setHintStyle(e.target.value as HintStyle)}
                >
                  <option value="counterattack">Counterattacking Chess</option>
                  <option value="nakamura">Nakamura · Taktis &amp; Pragmatis (80.744 partai)</option>
                  <option value="petrosian">Petrosian · Pertahanan posisi</option>
                  <option value="tal">Mikhail Tal · Sacrifice &amp; Attack</option>
                  <option value="objective">Objektif · pilihan engine</option>
                  <option value="sabotage-top">Asimetris · atas jebakan</option>
                </select>
              </label>
            </div>
          </div>

          <div className="setup-actions">
            <button type="submit" className="primary">Mulai bermain</button>
            <button type="button" className="secondary" onClick={onOpenImport}>Impor FEN / PGN</button>
          </div>
        </form>
      </div>

      <aside className="home-aside" aria-label="Profil dan riwayat partai">
        <section className="profile-panel">
          <div className="profile-top">
            <div className="profile-avatar" aria-hidden="true">{initial}</div>
            <div>
              <strong>{displayName}</strong>
              <small>
                {isGuest
                  ? 'Mode tamu · tersimpan di perangkat ini'
                  : `${session.user.email || 'Akun Supabase'} · sinkron aktif`}
              </small>
            </div>
          </div>
          <div className="profile-actions">
            {isGuest ? (
              <button type="button" className="secondary" onClick={onGoAuth}>Masuk / Daftar</button>
            ) : (
              <button type="button" className="secondary" onClick={onLogout}>Keluar akun</button>
            )}
          </div>
        </section>

        <section className="recent-panel">
          <div className="recent-head">
            <h2>Partai terakhir</h2>
            <button type="button" className="text-btn" onClick={onOpenHistory}>Semua riwayat</button>
          </div>
          {syncNote && <p className="recent-status">{syncNote}</p>}
          {recentGames.length === 0 ? (
            <p className="recent-empty">
              Belum ada partai tersimpan. Selesaikan satu partai untuk melihat riwayat dan evaluasi akurasi di sini.
            </p>
          ) : (
            <div className="recent-list">
              {recentGames.slice(0, 6).map(item => (
                <button key={item.id} type="button" className="game-item" onClick={() => onOpenGame(item)}>
                  <div className="game-top">
                    <strong>{item.title}</strong>
                    <span>{item.result}</span>
                  </div>
                  <small>
                    {new Date(item.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })}
                    {item.timeControl ? ` · ${item.timeControl}` : ''}
                    {item.accuracy != null ? ` · Akurasi ${item.accuracy.toFixed(0)}%` : ''}
                  </small>
                </button>
              ))}
            </div>
          )}
        </section>
      </aside>
    </section>
  );
}
