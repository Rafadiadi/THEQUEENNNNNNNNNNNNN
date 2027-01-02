-- Crescendo Supabase schema (profiles + cloud game history with strict Row Level Security)

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (char_length(trim(username)) >= 2 and char_length(username) <= 32),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles
  for select using (auth.uid() = id);

create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

create table if not exists public.games (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  client_game_id text not null,
  played_at timestamptz not null default now(),
  play_mode text not null default 'bot',
  time_control text not null default 'Tanpa waktu',
  engine text not null default 'reckless',
  result text not null default '*',
  player_color text not null default 'w',
  title text not null default 'Partai Crescendo',
  pgn text not null,
  accuracy numeric(5,1),
  created_at timestamptz not null default now(),
  unique (user_id, client_game_id)
);

create index if not exists games_user_played_idx on public.games (user_id, played_at desc);

alter table public.games enable row level security;

create policy "games_select_own" on public.games
  for select using (auth.uid() = user_id);

create policy "games_insert_own" on public.games
  for insert with check (auth.uid() = user_id);

create policy "games_update_own" on public.games
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "games_delete_own" on public.games
  for delete using (auth.uid() = user_id);
