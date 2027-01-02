import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL, isSupabaseConfigured } from './supabase-config';
import type { AuthSession, Color, RecentGameItem } from './types';

const GUEST_STORAGE_KEY = 'crescendo-guest-v1';

let client: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
  }
  return client;
}

function friendlyAuthError(message: string): string {
  const low = message.toLowerCase();
  if (low.includes('invalid login credentials')) return 'Email atau kata sandi salah. Periksa kembali lalu coba lagi.';
  if (low.includes('email not confirmed')) return 'Email belum dikonfirmasi. Cek kotak masuk email kamu untuk verifikasi.';
  if (low.includes('already registered')) return 'Email ini sudah terdaftar. Gunakan tab Masuk.';
  if (low.includes('at least')) return 'Kata sandi minimal 6 karakter.';
  if (low.includes('failed to fetch') || low.includes('network')) return 'Tidak dapat terhubung ke server Supabase. Kamu tetap bisa memakai mode Tamu (Offline).';
  return message || 'Permintaan akun gagal. Coba lagi sebentar.';
}

export function loadGuestSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.mode === 'guest') return parsed as AuthSession;
  } catch {}
  return null;
}

export function enterGuestSession(name = 'Tamu'): AuthSession {
  const clean = String(name || 'Tamu').trim().slice(0, 32) || 'Tamu';
  const session: AuthSession = {
    mode: 'guest',
    user: { id: 'guest', username: clean, email: null },
    updatedAt: Date.now(),
  };
  try { window.localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(session)); } catch {}
  return session;
}

export function clearGuestSession(): void {
  try { window.localStorage.removeItem(GUEST_STORAGE_KEY); } catch {}
}

export async function restoreAuthSession(): Promise<AuthSession | null> {
  const sb = getSupabaseClient();
  if (sb) {
    try {
      const { data } = await sb.auth.getSession();
      const user = data.session?.user;
      if (user) {
        let username = (user.user_metadata?.username as string | undefined) || user.email?.split('@')[0] || 'Pemain';
        const { data: profile } = await sb.from('profiles').select('username').eq('id', user.id).maybeSingle();
        if (profile?.username) username = profile.username;
        return { mode: 'supabase', user: { id: user.id, username, email: user.email || null } };
      }
    } catch {}
  }
  return loadGuestSession();
}

export async function signUpWithSupabase({
  email,
  password,
  username,
}: {
  email: string;
  password: string;
  username: string;
}): Promise<{ session: AuthSession | null; needsConfirmation: boolean }> {
  const cleanName = username.trim().slice(0, 32);
  const cleanEmail = email.trim().toLowerCase();
  if (cleanName.length < 2) throw new Error('Nama pengguna minimal 2 karakter.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Masukkan alamat email yang valid.');
  if (password.length < 6) throw new Error('Kata sandi minimal 6 karakter.');

  const sb = getSupabaseClient();
  if (!sb) throw new Error('Server Supabase belum dihubungkan. Gunakan Lanjut sebagai Tamu (Offline).');

  const { data, error } = await sb.auth.signUp({
    email: cleanEmail,
    password,
    options: { data: { username: cleanName } },
  });
  if (error) throw new Error(friendlyAuthError(error.message));

  if (data.session && data.user) {
    clearGuestSession();
    await sb.from('profiles').upsert({
      id: data.user.id,
      username: cleanName,
      updated_at: new Date().toISOString(),
    });
    return {
      session: {
        mode: 'supabase',
        user: { id: data.user.id, username: cleanName, email: data.user.email || cleanEmail },
      },
      needsConfirmation: false,
    };
  }
  return { session: null, needsConfirmation: true };
}

export async function signInWithSupabase({
  email,
  password,
}: {
  email: string;
  password: string;
}): Promise<AuthSession> {
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Masukkan alamat email yang valid.');
  if (!password) throw new Error('Masukkan kata sandi terlebih dahulu.');

  const sb = getSupabaseClient();
  if (!sb) throw new Error('Server Supabase belum dihubungkan. Gunakan Lanjut sebagai Tamu (Offline).');

  const { data, error } = await sb.auth.signInWithPassword({ email: cleanEmail, password });
  if (error || !data.user) throw new Error(friendlyAuthError(error?.message || 'Gagal masuk.'));

  clearGuestSession();
  let username = (data.user.user_metadata?.username as string | undefined) || cleanEmail.split('@')[0];
  try {
    const { data: profile } = await sb.from('profiles').select('username').eq('id', data.user.id).maybeSingle();
    if (profile?.username) username = profile.username;
  } catch {}
  return {
    mode: 'supabase',
    user: { id: data.user.id, username, email: data.user.email || cleanEmail },
  };
}

export async function signOutAll(): Promise<void> {
  clearGuestSession();
  const sb = getSupabaseClient();
  if (sb) {
    try { await sb.auth.signOut(); } catch {}
  }
}

export async function syncGameToCloud(
  session: AuthSession | null,
  payload: {
    id: string;
    playedAt: string;
    playMode: string;
    timeControl: string;
    engine: string;
    result: string;
    color: Color;
    title: string;
    pgn: string;
    accuracy?: number | null;
  },
): Promise<boolean> {
  if (!session || session.mode !== 'supabase' || !payload.pgn) return false;
  const sb = getSupabaseClient();
  if (!sb) return false;
  try {
    const { error } = await sb.from('games').upsert(
      {
        client_game_id: payload.id,
        user_id: session.user.id,
        played_at: payload.playedAt,
        play_mode: payload.playMode,
        time_control: payload.timeControl,
        engine: payload.engine,
        result: payload.result,
        player_color: payload.color,
        title: payload.title,
        pgn: payload.pgn,
        accuracy: Number.isFinite(payload.accuracy) ? Number(payload.accuracy!.toFixed(1)) : null,
      },
      { onConflict: 'user_id,client_game_id' },
    );
    return !error;
  } catch {
    return false;
  }
}

export async function fetchCloudGames(session: AuthSession | null, limit = 12): Promise<RecentGameItem[]> {
  if (!session || session.mode !== 'supabase') return [];
  const sb = getSupabaseClient();
  if (!sb) return [];
  try {
    const { data, error } = await sb
      .from('games')
      .select('client_game_id,played_at,time_control,result,player_color,title,pgn,accuracy')
      .eq('user_id', session.user.id)
      .order('played_at', { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) return [];
    return data.map(row => ({
      id: String(row.client_game_id),
      date: String(row.played_at),
      title: String(row.title || 'Partai Crescendo'),
      result: String(row.result || '*'),
      color: row.player_color === 'b' ? 'b' : 'w',
      pgn: String(row.pgn || ''),
      timeControl: row.time_control ? String(row.time_control) : 'Tanpa waktu',
      accuracy: typeof row.accuracy === 'number' ? row.accuracy : null,
      source: 'cloud',
    }));
  } catch {
    return [];
  }
}
