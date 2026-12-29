-- Playlist Twin: table for playlists that visitors choose to share.
create table if not exists public.shared_playlists (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  name text check (char_length(name) <= 100),
  source text check (char_length(source) <= 20),
  songs jsonb not null check (jsonb_typeof(songs) = 'array' and jsonb_array_length(songs) between 5 and 500)
);
alter table public.shared_playlists enable row level security;
create policy "anyone can share" on public.shared_playlists for insert to anon with check (true);
create policy "anyone can read" on public.shared_playlists for select to anon using (true);
grant select, insert on public.shared_playlists to anon;
