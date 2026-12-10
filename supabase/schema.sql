-- =========================================================
-- 가족 관계도 스튜디오 (Han Family Tree) Supabase DB Schema
-- Supabase SQL Editor에 전체 복사 후 실행(Run)하세요.
-- =========================================================

-- 1. 사용자 프로필 (카카오 로그인 시 자동 생성)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null default '가족 구성원',
  avatar_url text default '',
  created_at timestamptz not null default now()
);

-- 신규 Auth 유저 가입 시 profiles 자동 생성 트리거
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, nickname, avatar_url)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data->>'name',
      new.raw_user_meta_data->>'full_name',
      new.raw_user_meta_data->>'preferred_username',
      '카카오 사용자'
    ),
    coalesce(
      new.raw_user_meta_data->>'avatar_url',
      new.raw_user_meta_data->>'picture',
      ''
    )
  )
  on conflict (id) do update set
    nickname = excluded.nickname,
    avatar_url = excluded.avatar_url;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 2. 가계도 테이블
create table if not exists public.family_trees (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text default '',
  owner_id uuid not null references public.profiles(id) on delete cascade,
  home_person_id text default null,
  people_json jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. 가계도 멤버 & 권한 (owner / editor / viewer + 허용된 배우자 가문 목록)
create table if not exists public.tree_members (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null references public.family_trees(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  allowed_clan_ids text[] not null default '{}',
  joined_at timestamptz not null default now(),
  unique(tree_id, user_id)
);

-- 4. 초대 코드 & 링크
create table if not exists public.tree_invites (
  code text primary key,
  tree_id uuid not null references public.family_trees(id) on delete cascade,
  role text not null check (role in ('editor', 'viewer')) default 'viewer',
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- 5. 배우자 가계도 열람 허용 요청
create table if not exists public.clan_access_requests (
  id uuid primary key default gen_random_uuid(),
  tree_id uuid not null references public.family_trees(id) on delete cascade,
  requester_id uuid not null references public.profiles(id) on delete cascade,
  requester_name text not null,
  focal_person_id text not null,
  clan_label text not null,
  status text not null check (status in ('pending', 'approved', 'rejected')) default 'pending',
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

-- =========================================================
-- Row Level Security (RLS) 정책
-- =========================================================
alter table public.profiles enable row level security;
alter table public.family_trees enable row level security;
alter table public.tree_members enable row level security;
alter table public.tree_invites enable row level security;
alter table public.clan_access_requests enable row level security;

-- profiles: 로그인한 사용자는 프로필 조회 가능, 본인 프로필 수정 가능
create policy "profiles_select_authenticated"
  on public.profiles for select to authenticated using (true);
create policy "profiles_update_own"
  on public.profiles for update to authenticated using (auth.uid() = id);

-- family_trees: 멤버(owner/editor/viewer)만 조회, owner/editor만 수정, 로그인 유저 생성 가능
create policy "trees_select_member"
  on public.family_trees for select to authenticated
  using (
    owner_id = auth.uid()
    or exists (
      select 1 from public.tree_members tm
      where tm.tree_id = id and tm.user_id = auth.uid()
    )
  );

create policy "trees_insert_owner"
  on public.family_trees for insert to authenticated
  with check (owner_id = auth.uid());

create policy "trees_update_editor"
  on public.family_trees for update to authenticated
  using (
    owner_id = auth.uid()
    or exists (
      select 1 from public.tree_members tm
      where tm.tree_id = id and tm.user_id = auth.uid() and tm.role in ('owner', 'editor')
    )
  );

create policy "trees_delete_owner"
  on public.family_trees for delete to authenticated
  using (owner_id = auth.uid());

-- tree_members: 본인 멤버십 또는 내가 소유한 가계도의 멤버 목록 조회/수정
create policy "members_select_own_or_owner"
  on public.tree_members for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.family_trees ft
      where ft.id = tree_id and ft.owner_id = auth.uid()
    )
  );

create policy "members_insert_self_or_owner"
  on public.tree_members for insert to authenticated
  with check (
    user_id = auth.uid()
    or exists (
      select 1 from public.family_trees ft
      where ft.id = tree_id and ft.owner_id = auth.uid()
    )
  );

create policy "members_update_owner"
  on public.tree_members for update to authenticated
  using (
    exists (
      select 1 from public.family_trees ft
      where ft.id = tree_id and ft.owner_id = auth.uid()
    )
  );

-- tree_invites: 누구나 코드 검증 조회 가능(로그인 시), owner/editor만 생성
create policy "invites_select_authenticated"
  on public.tree_invites for select to authenticated using (true);

create policy "invites_insert_editor"
  on public.tree_invites for insert to authenticated
  with check (
    exists (
      select 1 from public.family_trees ft
      where ft.id = tree_id and (
        ft.owner_id = auth.uid()
        or exists (
          select 1 from public.tree_members tm
          where tm.tree_id = ft.id and tm.user_id = auth.uid() and tm.role in ('owner', 'editor')
        )
      )
    )
  );

-- clan_access_requests: 요청자 본인 또는 가계도 소유자 조회/처리
create policy "requests_select_participant"
  on public.clan_access_requests for select to authenticated
  using (
    requester_id = auth.uid()
    or exists (
      select 1 from public.family_trees ft
      where ft.id = tree_id and ft.owner_id = auth.uid()
    )
  );

create policy "requests_insert_member"
  on public.clan_access_requests for insert to authenticated
  with check (
    requester_id = auth.uid()
    and exists (
      select 1 from public.tree_members tm
      where tm.tree_id = tree_id and tm.user_id = auth.uid()
    )
  );

create policy "requests_update_owner"
  on public.clan_access_requests for update to authenticated
  using (
    exists (
      select 1 from public.family_trees ft
      where ft.id = tree_id and ft.owner_id = auth.uid()
    )
  );
