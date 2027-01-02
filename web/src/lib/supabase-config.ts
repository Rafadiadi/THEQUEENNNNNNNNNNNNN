// Public Supabase connection for Crescendo (ap-southeast-1, RLS enforced on all tables).
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://koygxfzgslqwgmuabtpz.supabase.co';
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable__dCUWAOvf6MNGv1sp-_m8g_YrbIVtWy';

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}
