-- Keep game capabilities discoverable using only the public client key.
create table if not exists public.scorebook_game_types (
  game_id text primary key
);

insert into public.scorebook_game_types (game_id)
values ('farkle'), ('dutch-blitz'), ('three-thirteen'), ('custom'), ('yacht')
on conflict (game_id) do nothing;

alter table public.scorebook_game_types enable row level security;
revoke all on public.scorebook_game_types from public, anon, authenticated;
grant select on public.scorebook_game_types to anon, authenticated;
drop policy if exists scorebook_game_types_read on public.scorebook_game_types;
create policy scorebook_game_types_read on public.scorebook_game_types
  for select to anon, authenticated using (true);

-- Keep the old check in force until the replacement covers every existing row.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.games'::regclass and conname = 'games_game_id_supported_fkey'
  ) then
    alter table public.games add constraint games_game_id_supported_fkey
      foreign key (game_id) references public.scorebook_game_types (game_id) not valid;
  end if;
end $$;

alter table public.games validate constraint games_game_id_supported_fkey;
alter table public.games drop constraint if exists games_game_id_check;

notify pgrst, 'reload schema';
