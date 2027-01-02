'use client';

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { normalizeTimeControl } from '@/lib/clock';
import type { CoreSettings, EngineMeta } from '@/lib/core-bridge';
import type { BoardViewMode, Color, EngineId, GameLaunchConfig, HintStyle, PlayMode, RecentGameItem, SkillLevel } from '@/lib/types';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-box">
        <div className="dialog-top">
          <h2>{title}</h2>
          <button type="button" className="close" aria-label="Tutup dialog" onClick={onClose}>×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SettingsModal({
  engines,
  currentEngine,
  engineStatus,
  engineLocked,
  boardView,
  settings,
  versionLabel,
  updateStatus,
  hasTauri,
  onSelectEngine,
  onBoardView,
  onToggleSetting,
  onVolume,
  onTestBrilliant,
  onForgetLessons,
  onForgetLines,
  onCheckUpdate,
  onOpenGamesFolder,
  onClose,
}: {
  engines: Record<EngineId, EngineMeta>;
  currentEngine: EngineId;
  engineStatus: string;
  engineLocked: boolean;
  boardView: BoardViewMode;
  settings: CoreSettings | null;
  versionLabel: string;
  updateStatus: string;
  hasTauri: boolean;
  onSelectEngine: (id: EngineId) => void;
  onBoardView: (view: BoardViewMode) => void;
  onToggleSetting: (key: keyof CoreSettings, val: boolean) => void;
  onVolume: (val: number) => void;
  onTestBrilliant: () => void;
  onForgetLessons: () => void;
  onForgetLines: () => void;
  onCheckUpdate: () => void;
  onOpenGamesFolder: () => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');

  return (
    <Modal title="Pengaturan" onClose={onClose}>
      <h3 style={{ marginBottom: 6 }}>Engine</h3>
      <div>
        {(Object.entries(engines) as Array<[EngineId, EngineMeta]>).map(([id, meta]) => (
          <label key={id} className="pref">
            <span>
              {meta.label}
              <small>{meta.about ?? `Versi ${meta.note} · unduhan ${meta.mb} MB`}</small>
            </span>
            <input
              type="radio"
              name="engine"
              value={id}
              checked={currentEngine === id}
              disabled={engineLocked && currentEngine !== id}
              onChange={() => onSelectEngine(id)}
            />
          </label>
        ))}
      </div>
      <p className="setting-note" style={{ marginTop: 8 }}>{engineStatus}</p>
      {engineLocked && <p className="setting-note">Bisa diganti setelah langkah atau analisis selesai.</p>}

      <h3 style={{ marginTop: 20, marginBottom: 6 }}>Papan dan Suara</h3>
      <label className="pref" htmlFor="setViewSelect">
        <span>Tampilan papan</span>
        <select id="setViewSelect" style={{ width: 96 }} value={boardView} onChange={e => onBoardView(e.target.value as BoardViewMode)}>
          <option value="3d">3D</option>
          <option value="2d">2D</option>
        </select>
      </label>

      {settings && (
        <>
          <label className="pref">
            <span>Tandai langkah legal<small>Titik pada petak tujuan setelah bidak dipilih.</small></span>
            <input type="checkbox" checked={settings.showMoves} onChange={e => onToggleSetting('showMoves', e.target.checked)} />
          </label>
          <label className="pref">
            <span>Promosi langsung jadi menteri<small>Lewati pilihan bidak saat pion sampai di ujung.</small></span>
            <input type="checkbox" checked={settings.autoQueen} onChange={e => onToggleSetting('autoQueen', e.target.checked)} />
          </label>
          <label className="pref">
            <span>Rayakan langkah Brilliant<small>Banner cyan plus efek bass gema besar.</small></span>
            <input type="checkbox" checked={settings.celebrate} onChange={e => onToggleSetting('celebrate', e.target.checked)} />
          </label>
          <label className="pref">
            <span>Suara bidak kayu realistis</span>
            <input type="checkbox" checked={settings.sound} onChange={e => onToggleSetting('sound', e.target.checked)} />
          </label>
          <label className="pref">
            <span>Volume ({Math.round(settings.volume)}%)</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              disabled={!settings.sound}
              value={Math.round(settings.volume)}
              onChange={e => onVolume(Number(e.target.value))}
            />
          </label>
          <div className="pref">
            <span>Uji efek suara Brilliant<small>Dengarkan efek bass gema besar sekarang.</small></span>
            <button type="button" className="secondary" onClick={onTestBrilliant}>Uji suara</button>
          </div>

          <h3 style={{ marginTop: 20, marginBottom: 6 }}>Belajar dan Data</h3>
          <label className="pref">
            <span>Belajar dari setiap partai<small>Langkah gagal dihindari di partai berikutnya.</small></span>
            <input type="checkbox" checked={settings.learn} onChange={e => onToggleSetting('learn', e.target.checked)} />
          </label>
          <div className="pref">
            <span>Hapus pelajaran lama<small>File PGN di folder tidak ikut terhapus.</small></span>
            <button type="button" className="secondary" onClick={() => { onForgetLessons(); setNote('Pelajaran dan riwayat lokal dihapus.'); }}>Hapus</button>
          </div>
          <div className="pref">
            <span>Lupakan variasi partai lama<small>Saran Sacrifice dan Adaptif mulai variasi baru.</small></span>
            <button type="button" className="secondary" onClick={() => { onForgetLines(); setNote('Memori variasi langkah dikosongkan.'); }}>Lupakan</button>
          </div>
        </>
      )}

      {hasTauri && (
        <>
          <h3 style={{ marginTop: 20, marginBottom: 6 }}>Aplikasi Desktop</h3>
          <div className="pref">
            <span>Folder partai PGN<small>Simpan otomatis di Documents\Crescendo\Games</small></span>
            <button type="button" className="secondary" onClick={onOpenGamesFolder}>Buka folder</button>
          </div>
          <div className="pref">
            <span>{versionLabel}<small>{updateStatus}</small></span>
            <button type="button" className="secondary" onClick={onCheckUpdate}>Cek sekarang</button>
          </div>
        </>
      )}

      {note && <p className="setting-note" style={{ color: 'var(--mint)', marginTop: 10 }}>{note}</p>}
    </Modal>
  );
}

export function NewGameModal({
  initial,
  onStart,
  onClose,
}: {
  initial: GameLaunchConfig;
  onStart: (cfg: GameLaunchConfig) => void;
  onClose: () => void;
}) {
  const [playMode, setPlayMode] = useState<PlayMode>(initial.playMode);
  const [timeSelect, setTimeSelect] = useState<string>(
    initial.timeControl.mode === 'custom' ? 'custom' : initial.timeControl.id,
  );
  const [customMin, setCustomMin] = useState<number>(initial.timeControl.minutes || 10);
  const [customInc, setCustomInc] = useState<number>(initial.timeControl.increment || 5);
  const [botSkill, setBotSkill] = useState<SkillLevel>(initial.botSkill);
  const [hintSkill, setHintSkill] = useState<SkillLevel>(initial.hintSkill);
  const [color, setColor] = useState<Color | 'random'>(initial.color);

  function parseSkillVal(val: string): SkillLevel {
    if (val === 'adaptive' || val === 'sacrifice' || val === 'heaven') return val;
    const n = Number(val);
    return (n === 0 || n === 5 || n === 12 || n === 20) ? n : 20;
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const tc = timeSelect === 'none'
      ? normalizeTimeControl({ mode: 'none' })
      : timeSelect === 'custom'
        ? normalizeTimeControl({ mode: 'custom', minutes: customMin, increment: customInc })
        : normalizeTimeControl({ mode: 'timed', id: timeSelect });
    onStart({
      ...initial,
      playMode,
      timeControl: tc,
      botSkill,
      hintSkill,
      color,
    });
    onClose();
  }

  return (
    <Modal title="Permainan baru" onClose={onClose}>
      <form className="auth-form" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="modalNewMode">Mode permainan</label>
          <select id="modalNewMode" value={playMode} onChange={e => setPlayMode(e.target.value as PlayMode)}>
            <option value="bot">Lawan bot</option>
            <option value="manual">Kontrol penuh · gerakkan kedua warna</option>
          </select>
        </div>

        <div>
          <label htmlFor="modalNewTime">Kontrol waktu</label>
          <select id="modalNewTime" value={timeSelect} onChange={e => setTimeSelect(e.target.value)}>
            <option value="none">Tanpa waktu · bebas</option>
            <option value="1+0">Bullet 1 + 0</option>
            <option value="2+1">Bullet 2 + 1</option>
            <option value="3+0">Blitz 3 + 0</option>
            <option value="3+2">Blitz 3 + 2</option>
            <option value="5+0">Blitz 5 + 0</option>
            <option value="10+0">Rapid 10 + 0</option>
            <option value="15+10">Rapid 15 + 10</option>
            <option value="30+0">Klasik 30 + 0</option>
            <option value="custom">Custom waktu…</option>
          </select>
          {timeSelect === 'custom' && (
            <div className="custom-time-inline">
              <label htmlFor="modalCustomMin">
                <span>Menit</span>
                <input id="modalCustomMin" type="number" min={1} max={180} value={customMin} onChange={e => setCustomMin(Number(e.target.value) || 1)} />
              </label>
              <label htmlFor="modalCustomInc">
                <span>Increment (dtk)</span>
                <input id="modalCustomInc" type="number" min={0} max={60} value={customInc} onChange={e => setCustomInc(Number(e.target.value) || 0)} />
              </label>
            </div>
          )}
        </div>

        <div>
          <label htmlFor="modalBotLevel">Level bot lawan</label>
          <select id="modalBotLevel" disabled={playMode === 'manual'} value={String(botSkill)} onChange={e => setBotSkill(parseSkillVal(e.target.value))}>
            <option value="0">Santai · Level 1</option>
            <option value="5">Menengah · Level 2</option>
            <option value="12">Menantang · Level 3</option>
            <option value="20">Maksimal · Level 4</option>
            <option value="adaptive">Adaptif · seperti manusia</option>
            <option value="sacrifice">Sacrifice · sering blunder</option>
            <option value="heaven">Heaven · semua engine</option>
          </select>
        </div>

        <div>
          <label htmlFor="modalHintLevel">Level rekomendasi untukmu</label>
          <select id="modalHintLevel" value={String(hintSkill)} onChange={e => setHintSkill(parseSkillVal(e.target.value))}>
            <option value="0">Santai · Level 1</option>
            <option value="5">Menengah · Level 2</option>
            <option value="12">Menantang · Level 3</option>
            <option value="20">Maksimal · Level 4</option>
            <option value="adaptive">Adaptif · mengikuti lawan</option>
            <option value="sacrifice">Sacrifice · pengorbanan sehat</option>
            <option value="heaven">Heaven · semua engine</option>
          </select>
        </div>

        <div>
          <label htmlFor="modalColor">{playMode === 'manual' ? 'Sudut pandang papan' : 'Main sebagai'}</label>
          <select id="modalColor" value={color} onChange={e => setColor(e.target.value as Color | 'random')}>
            <option value="w">{playMode === 'manual' ? 'Putih di bawah' : 'Putih · kamu mulai'}</option>
            <option value="b">{playMode === 'manual' ? 'Hitam di bawah' : 'Hitam · bot mulai'}</option>
            <option value="random">Acak</option>
          </select>
        </div>

        <button type="submit" className="primary wide" style={{ marginTop: 6 }}>Mulai bermain</button>
      </form>
    </Modal>
  );
}

export function ImportModal({ onImport, onClose }: { onImport: (text: string) => string | null; onClose: () => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const err = onImport(text);
    if (err) setError(err);
    else onClose();
  }

  return (
    <Modal title="Impor posisi" onClose={onClose}>
      <p className="setting-note">Tempel FEN untuk bermain dari posisi tertentu, atau PGN untuk melanjutkan atau menganalisis partai.</p>
      <form className="auth-form" onSubmit={handleSubmit}>
        <div>
          <label htmlFor="importTextarea">FEN atau PGN</label>
          <textarea
            id="importTextarea"
            rows={5}
            spellCheck={false}
            placeholder="Tempel FEN atau PGN…"
            value={text}
            onChange={e => { setText(e.target.value); setError(''); }}
          />
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button type="submit" className="primary wide">Buka posisi</button>
      </form>
    </Modal>
  );
}

export function HistoryModal({
  games,
  onOpenGame,
  onExportAll,
  onClose,
}: {
  games: RecentGameItem[];
  onOpenGame: (item: RecentGameItem) => void;
  onExportAll: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Riwayat partai" onClose={onClose}>
      <div className="recent-head" style={{ marginBottom: 12 }}>
        <p className="setting-note" style={{ margin: 0 }}>
          {games.length ? `${games.length} partai tersimpan (lokal dan akun).` : 'Belum ada partai selesai.'}
        </p>
        {games.length > 0 && (
          <button type="button" className="text-btn" onClick={onExportAll}>Ekspor semua PGN</button>
        )}
      </div>
      {games.length === 0 ? (
        <p className="recent-empty">Selesaikan minimal satu partai untuk mulai menyimpan riwayat dan evaluasi permainan di sini.</p>
      ) : (
        <div className="recent-list">
          {games.map(item => (
            <button key={`${item.source}-${item.id}`} type="button" className="game-item" onClick={() => { onOpenGame(item); onClose(); }}>
              <div className="game-top">
                <strong>{item.title}</strong>
                <span>{item.result}</span>
              </div>
              <small>
                {new Date(item.date).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}
                {item.timeControl ? ` · ${item.timeControl}` : ''}
                {item.accuracy != null ? ` · Akurasi ${item.accuracy.toFixed(0)}%` : ''}
                {item.source === 'cloud' ? ' · Cloud' : ''}
              </small>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function PromotionModal({ color, onPick }: { color: Color; onPick: (piece: 'q' | 'r' | 'b' | 'n') => void }) {
  const names: Record<'q' | 'r' | 'b' | 'n', string> = { q: 'Menteri', r: 'Benteng', b: 'Gajah', n: 'Kuda' };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Pilih promosi bidak">
      <div className="modal-box" style={{ maxWidth: 380 }}>
        <h2>Pilih bidak promosi</h2>
        <div className="promo-grid">
          {(['q', 'r', 'b', 'n'] as const).map(type => (
            <button key={type} type="button" aria-label={names[type]} onClick={() => onPick(type)}>
              <img src={`/pieces/${color}${type.toUpperCase()}.svg`} alt={names[type]} width={64} height={64} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function HelpModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Panduan Crescendo" onClose={onClose}>
      <p className="setting-note">
        Crescendo berjalan dengan antarmuka <strong>Next.js + TypeScript</strong> di atas shell desktop <strong>Rust (Tauri)</strong> dan lima engine catur lokal.
      </p>
      <ol style={{ paddingLeft: 20, color: 'var(--muted)', display: 'grid', gap: 8 }}>
        <li><strong style={{ color: 'var(--text)' }}>Beranda dan Kontrol Waktu</strong>: pilih Lawan Bot atau Kontrol Penuh, atur preset waktu (Bullet, Blitz, Rapid, Klasik), Custom menit plus increment, atau Tanpa Waktu.</li>
        <li><strong style={{ color: 'var(--text)' }}>Saran dan Gaya Main</strong>: tersedia gaya Nakamura (dilatih dari 80.744 partai), Mikhail Tal, Petrosian, Counterattack, serta level Adaptif, Sacrifice, dan Heaven (God).</li>
        <li><strong style={{ color: 'var(--text)' }}>Suara dan Musik YouTube</strong>: buka menu Musik di bar atas untuk menempel link video atau playlist YouTube langsung tanpa membuka browser lain.</li>
        <li><strong style={{ color: 'var(--text)' }}>Navigasi Keyboard</strong>: gunakan tombol panah Kiri dan Kanan untuk menelusuri catatan langkah.</li>
      </ol>
    </Modal>
  );
}

export function AboutModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Tentang Crescendo" onClose={onClose}>
      <p className="setting-note">
        Crescendo 2.0.4: aplikasi latihan catur dengan lima engine WebAssembly (Reckless 0.10-dev, Stockfish 19, PlentyChess 8.0.0, Obsidian 16, dan Leela Chess Zero 0.32.1 berpasangan dengan Reckless), dibangun dengan Next.js + TypeScript + Rust Tauri.
      </p>
      <p className="setting-note">
        Arsip referensi gaya Nakamura berasal dari PGN Mentor dan arsip publik bulanan Chess.com Hikaru (80.744 partai), arsip Mikhail Tal dari PGN Mentor (2.431 partai), dan bidak Cburnett (CC BY-SA 3.0) dari Lichess.
      </p>
    </Modal>
  );
}
