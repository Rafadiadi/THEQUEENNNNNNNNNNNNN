'use client';

import { useState, type FormEvent } from 'react';
import { isSupabaseConfigured } from '@/lib/supabase-config';
import { enterGuestSession, signInWithSupabase, signUpWithSupabase } from '@/lib/supabase';
import type { AuthSession } from '@/lib/types';

interface AuthScreenProps {
  onSuccess: (session: AuthSession) => void;
}

export function AuthScreen({ onSuccess }: AuthScreenProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; ok: boolean } | null>(null);
  const configured = isSupabaseConfigured();

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      if (tab === 'register') {
        const res = await signUpWithSupabase({ email, password, username });
        if (res.session) {
          onSuccess(res.session);
        } else if (res.needsConfirmation) {
          setFeedback({
            text: 'Akun berhasil dibuat. Periksa kotak masuk email kamu untuk konfirmasi, lalu masuk lewat tab Masuk.',
            ok: true,
          });
          setTab('login');
        }
      } else {
        const session = await signInWithSupabase({ email, password });
        onSuccess(session);
      }
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'Gagal memproses akun.', ok: false });
    } finally {
      setBusy(false);
    }
  }

  function handleGuest() {
    const session = enterGuestSession(username.trim() || 'Tamu');
    onSuccess(session);
  }

  return (
    <section className="auth-shell" aria-labelledby="authHeading">
      <div className="auth-intro">
        <h1 id="authHeading">Latihan catur terarah di papanmu sendiri.</h1>
        <p className="auth-lead">
          Pilih lima engine lokal, atur waktu bermain sesuai ritmemu, dan simpan catatan setiap partai di akun maupun perangkat ini.
        </p>
        <ul className="auth-facts">
          <li><strong>Lima engine di perangkat</strong>: Reckless, Stockfish 19, PlentyChess, Obsidian, dan Leela (Lc0).</li>
          <li><strong>Kontrol waktu fleksibel</strong>: main bebas tanpa jam, preset Bullet sampai Klasik, atau waktu custom.</li>
          <li><strong>Audio papan dan musik YouTube</strong>: suara bidak kayu realistis, efek Brilliant, dan pemutar musik langsung di dalam app.</li>
        </ul>
      </div>

      <div className="auth-card">
        <div className="auth-tabs" role="tablist" aria-label="Pilih cara masuk">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'login'}
            className={tab === 'login' ? 'active' : ''}
            onClick={() => { setTab('login'); setFeedback(null); }}
          >
            Masuk
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'register'}
            className={tab === 'register' ? 'active' : ''}
            onClick={() => { setTab('register'); setFeedback(null); }}
          >
            Daftar
          </button>
        </div>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {tab === 'register' && (
            <div>
              <label htmlFor="authUsername">Nama pengguna</label>
              <input
                id="authUsername"
                type="text"
                autoComplete="username"
                maxLength={32}
                placeholder="Nama tampilanmu"
                value={username}
                onChange={e => setUsername(e.target.value)}
                disabled={busy}
              />
            </div>
          )}

          <div>
            <label htmlFor="authEmail">Email</label>
            <input
              id="authEmail"
              type="email"
              autoComplete="email"
              required
              placeholder="nama@email.com"
              value={email}
              onChange={e => setEmail(e.target.value)}
              disabled={busy}
            />
          </div>

          <div>
            <label htmlFor="authPassword">Kata sandi</label>
            <input
              id="authPassword"
              type="password"
              autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
              minLength={6}
              required
              placeholder="Minimal 6 karakter"
              value={password}
              onChange={e => setPassword(e.target.value)}
              disabled={busy}
            />
          </div>

          <p className={`auth-feedback${feedback?.ok ? ' ok' : ''}`} role="alert" aria-live="polite">
            {feedback?.text || ''}
          </p>

          <button type="submit" className="primary wide" disabled={busy}>
            {busy
              ? (tab === 'register' ? 'Mendaftarkan akun…' : 'Memeriksa akun…')
              : (tab === 'register' ? 'Buat akun' : 'Masuk ke Crescendo')}
          </button>
        </form>

        <div className="auth-divider"><span>atau main tanpa akun</span></div>

        <button type="button" className="secondary wide" onClick={handleGuest} disabled={busy}>
          Lanjut sebagai Tamu (Offline)
        </button>

        <p className="auth-note">
          {configured
            ? 'Akun Supabase aktif. Riwayat partai otomatis tersinkron saat kamu masuk.'
            : 'Mode Tamu langsung siap dipakai secara offline. Login Supabase aktif begitu proyek database tersambung.'}
        </p>
      </div>
    </section>
  );
}
