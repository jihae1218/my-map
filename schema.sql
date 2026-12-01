-- 내 지도 기록: Supabase SQL Editor에 통째로 붙여 넣고 Run

-- 1) 장소 (핀)
create table if not exists public.places (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name        text not null,
  lat         double precision not null,
  lng         double precision not null,
  gu          text,                       -- 서울 구 이름 (서울 밖이면 null)
  created_at  timestamptz not null default now()
);

-- 2) 방문 기록 (장소 1개에 일자별 여러 건)
create table if not exists public.visits (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references auth.users(id) on delete cascade,
  place_id     uuid not null references public.places(id) on delete cascade,
  visit_date   date not null default current_date,
  amount       integer not null default 0 check (amount >= 0),
  memo         text,
  photo_paths  text[] not null default '{}',
  created_at   timestamptz not null default now()
);

create index if not exists visits_place_idx on public.visits(place_id);
create index if not exists visits_date_idx  on public.visits(user_id, visit_date);

-- 3) 본인 데이터만 읽고 쓰기
alter table public.places enable row level security;
alter table public.visits enable row level security;

drop policy if exists "own places" on public.places;
create policy "own places" on public.places
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own visits" on public.visits;
create policy "own visits" on public.visits
  for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 4) 사진 저장소 (비공개 버킷, 본인 폴더만)
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists "own photos" on storage.objects;
create policy "own photos" on storage.objects
  for all to authenticated
  using (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'photos' and (storage.foldername(name))[1] = auth.uid()::text);
