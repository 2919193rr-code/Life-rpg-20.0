create table if not exists public.life_rpg_state (
  user_id text primary key,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.life_rpg_state enable row level security;

grant usage on schema public to anon;
grant select, insert, update on public.life_rpg_state to anon;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'life_rpg_state'
      and policyname = 'temporary anon access'
  ) then
    create policy "temporary anon access"
    on public.life_rpg_state
    for all
    to anon
    using (true)
    with check (true);
  end if;
end $$;
