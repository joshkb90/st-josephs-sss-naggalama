-- ============================================================
-- St. Joseph's SSS Naggalama — Supabase schema
-- Run once in Supabase SQL Editor (after creating the project).
-- Roles: super_admin | editor | teacher | viewer
-- Public (anon) can only read published content and INSERT enquiries.
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- roles ----------
do $$ begin
  create type public.staff_role as enum ('super_admin','editor','teacher','viewer');
exception when duplicate_object then null; end $$;

-- ---------- profiles (1:1 with auth.users) ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  display_name text,
  role public.staff_role not null default 'viewer',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- articles ----------
create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  content text not null default '',            -- HTML from rich-text editor
  excerpt text,
  category text not null default 'Uncategorized',
  featured_image_url text,
  author_name text,
  author_id uuid references public.profiles(id) on delete set null,
  status text not null default 'draft'
    check (status in ('draft','submitted','under_review','approved','published','archived')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists articles_status_idx on public.articles(status, published_at desc);
alter table public.articles add column if not exists author_name text;

-- ---------- article revisions ----------
create table if not exists public.article_revisions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete cascade,
  title text, content text, category text, featured_image_url text,
  edited_by uuid references public.profiles(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

-- ---------- gallery albums & photos ----------
create table if not exists public.gallery_albums (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  is_published boolean not null default false,
  sort_order int not null default 0,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.gallery_photos (
  id uuid primary key default gen_random_uuid(),
  album_id uuid references public.gallery_albums(id) on delete set null,
  title text,
  caption text,
  description text,
  storage_path text not null,                  -- object key in public-media bucket (published) / media (draft)
  source_path text,                             -- retained private original for unpublish/replace
  consent_confirmed_at timestamptz,
  consent_confirmed_by uuid references public.profiles(id) on delete set null,
  is_published boolean not null default false,
  status text not null default 'draft' check (status in ('draft','submitted','approved','published','archived')),
  sort_order int not null default 0,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists photos_album_idx on public.gallery_photos(album_id, sort_order);
alter table public.gallery_photos add column if not exists source_path text;
alter table public.gallery_photos add column if not exists consent_confirmed_at timestamptz;
alter table public.gallery_photos add column if not exists consent_confirmed_by uuid references public.profiles(id) on delete set null;

-- ---------- approval comments / feedback ----------
create table if not exists public.approval_comments (
  id uuid primary key default gen_random_uuid(),
  article_id uuid references public.articles(id) on delete cascade,
  photo_id uuid references public.gallery_photos(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null check (action in ('submitted','approved','rejected','changes_requested','published','unpublished','comment')),
  note text,
  created_at timestamptz not null default now(),
  check (article_id is not null or photo_id is not null)
);

-- ---------- announcements ----------
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null default '',
  kind text not null default 'notice'
    check (kind in ('notice','admissions','academic','examination','event','administrative')),
  is_published boolean not null default false,
  starts_at timestamptz,
  expires_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- contact enquiries ----------
create table if not exists public.enquiries (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  email text,
  topic text not null default 'General enquiry',
  message text not null,
  status text not null default 'pending' check (status in ('pending','resolved','archived')),
  assigned_to uuid references public.profiles(id) on delete set null,
  internal_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists enquiries_status_idx on public.enquiries(status, created_at desc);

-- ---------- activity logs ----------
create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  actor_email text,
  action text not null,
  entity text,
  entity_id text,
  details jsonb,
  created_at timestamptz not null default now()
);
create index if not exists activity_idx on public.activity_logs(created_at desc);

-- ---------- in-portal notifications ----------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  message text not null,
  href text not null default 'articles.html',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_recipient_idx on public.notifications(recipient_id, created_at desc);

-- ---------- private server-side enquiry rate limit ----------
create table if not exists public.enquiry_rate_limits (
  ip_hash text primary key,
  window_started_at timestamptz not null,
  request_count integer not null default 1 check (request_count > 0)
);

-- ---------- website settings (key/value JSON) ----------
create table if not exists public.site_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.site_settings(key, value) values
  ('contact', '{"phone":"+256 414 376935","email":"naggalamast@gmail.com","address":"Kayunga Road, 40km from Kampala","hours":"Monday - Friday, 8:00 a.m. - 5:00 p.m."}'::jsonb),
  ('socials', '{"facebook":"https://www.facebook.com/p/St-Joseph-Senior-Secondary-School-Naggalama-100083639580983/","x":"https://x.com/StNagalama81845","instagram":"https://www.instagram.com/ig.naggalama/","tiktok":"https://www.tiktok.com/discover/st-josephs-naggalama-secondary-school?lang=en","linkedin":"https://www.linkedin.com/school/st-joseph-s-s-s-s-naggalama/?originalSubdomain=ug","whatsapp":"https://wa.me/256700811715"}'::jsonb),
  ('homepage', '{"hero_image":"/assets/img/web/Arial-View.jpg","announcement_bar":true}'::jsonb),
  ('footer', '{"text":"St. Joseph''s Senior Secondary School Naggalama is a Catholic founded non-profit making private co-educational day and boarding school owned by the Registered Trustees of Lugazi Diocese. It was started in 1967 by Naggalama Parish."}'::jsonb),
  ('content_migrated', '{"articles":false}'::jsonb)
on conflict (key) do nothing;

-- ---------- helpers ----------
create or replace function public.my_role() returns public.staff_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;
create or replace function public.is_super() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'super_admin', false)
$$;
create or replace function public.is_editor() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('editor','super_admin'), false)
$$;
create or replace function public.is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('super_admin','editor','teacher'), false)
$$;
create or replace function public.is_active_user() returns boolean language sql stable security definer set search_path = public as $$
  select public.my_role() is not null
$$;
create or replace function public.is_service_role() returns boolean language sql stable as $$
  select coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
$$;
create or replace function public.log_activity(p_action text, p_entity text, p_entity_id text, p_details jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.activity_logs(actor_id, actor_email, action, entity, entity_id, details)
  values (auth.uid(), (select email from public.profiles where id = auth.uid()), p_action, p_entity, p_entity_id, coalesce(p_details,'{}'::jsonb));
end $$;

-- updated_at touch
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
do $$ begin
  for t in select unnest(array['articles','gallery_albums','gallery_photos','announcements','enquiries','profiles']) loop
    execute format('drop trigger if exists trg_touch_%s on public.%s', t, t);
    execute format('create trigger trg_touch_%s before update on public.%s for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- prevent role escalation: only a super administrator (or the trusted server
-- function) may change staff roles/status. Protect the last active super admin.
create or replace function public.guard_profile_role() returns trigger language plpgsql as $$
begin
  if new.id is distinct from old.id then
    raise exception 'Profile identity cannot be changed';
  end if;
  if new.email is distinct from old.email and not public.is_super() and not public.is_service_role() then
    raise exception 'Only an administrator may change the profile email';
  end if;
  if (new.role is distinct from old.role or new.is_active is distinct from old.is_active)
     and auth.uid() is not null and not public.is_super() and not public.is_service_role() then
    raise exception 'Only a super administrator may change roles or account status';
  end if;
  if old.role = 'super_admin' and old.is_active
     and (new.role <> 'super_admin' or not new.is_active)
     and (select count(*) from public.profiles where role = 'super_admin' and is_active) <= 1 then
    raise exception 'At least one active Super Administrator must remain';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_profile on public.profiles;
create trigger trg_guard_profile before update on public.profiles
  for each row execute function public.guard_profile_role();

-- auto-create profile row on signup (role viewer until a super_admin promotes)
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, email, display_name, role)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)), 'viewer')
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
alter table public.articles enable row level security;
alter table public.article_revisions enable row level security;
alter table public.approval_comments enable row level security;
alter table public.gallery_albums enable row level security;
alter table public.gallery_photos enable row level security;
alter table public.announcements enable row level security;
alter table public.enquiries enable row level security;
alter table public.activity_logs enable row level security;
alter table public.site_settings enable row level security;
alter table public.notifications enable row level security;

-- Drop this project's policies first so the setup script can be safely rerun.
drop policy if exists profiles_read on public.profiles;
drop policy if exists profiles_update_super on public.profiles;
drop policy if exists profiles_update_own_name on public.profiles;
drop policy if exists articles_read_public on public.articles;
drop policy if exists articles_read_staff on public.articles;
drop policy if exists articles_insert on public.articles;
drop policy if exists articles_update on public.articles;
drop policy if exists articles_delete on public.articles;
drop policy if exists revisions_all on public.article_revisions;
drop policy if exists revisions_read on public.article_revisions;
drop policy if exists revisions_insert on public.article_revisions;
drop policy if exists approvals_read on public.approval_comments;
drop policy if exists approvals_insert on public.approval_comments;
drop policy if exists albums_read_public on public.gallery_albums;
drop policy if exists albums_read_staff on public.gallery_albums;
drop policy if exists albums_write on public.gallery_albums;
drop policy if exists albums_insert on public.gallery_albums;
drop policy if exists albums_update on public.gallery_albums;
drop policy if exists albums_delete on public.gallery_albums;
drop policy if exists photos_read_public on public.gallery_photos;
drop policy if exists photos_read_staff on public.gallery_photos;
drop policy if exists photos_insert on public.gallery_photos;
drop policy if exists photos_update on public.gallery_photos;
drop policy if exists photos_delete on public.gallery_photos;
drop policy if exists announcements_read_public on public.announcements;
drop policy if exists announcements_read_staff on public.announcements;
drop policy if exists announcements_write on public.announcements;
drop policy if exists announcements_insert on public.announcements;
drop policy if exists announcements_update on public.announcements;
drop policy if exists announcements_delete on public.announcements;
drop policy if exists enquiries_insert_public on public.enquiries;
drop policy if exists enquiries_read_staff on public.enquiries;
drop policy if exists enquiries_update_staff on public.enquiries;
drop policy if exists enquiries_delete_super on public.enquiries;
drop policy if exists activity_read on public.activity_logs;
drop policy if exists settings_read on public.site_settings;
drop policy if exists settings_write on public.site_settings;
drop policy if exists notifications_read_own on public.notifications;
drop policy if exists notifications_update_own on public.notifications;

-- profiles: everyone (signed-in staff) can read directory; super manages
create policy profiles_read on public.profiles for select
  using (auth.uid() is not null);
create policy profiles_update_super on public.profiles for update
  using (public.is_super()) with check (public.is_super());
create policy profiles_update_own_name on public.profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

-- articles: public reads published; staff manage by role/ownership
create policy articles_read_public on public.articles for select
  using (status = 'published');
create policy articles_read_staff on public.articles for select
  using (public.is_staff() or author_id = auth.uid() or public.my_role() = 'viewer' and author_id = auth.uid());
create policy articles_insert on public.articles for insert
  with check (public.is_staff() and author_id = auth.uid());
create policy articles_update on public.articles for update
  using (public.is_editor() or author_id = auth.uid())
  with check (public.is_editor() or author_id = auth.uid());
create policy articles_delete on public.articles for delete
  using (public.is_super() or (author_id = auth.uid() and status in ('draft','archived')));

-- revisions: staff attached to article
create policy revisions_all on public.article_revisions for all
  using (public.is_staff() or exists (select 1 from public.articles a where a.id = article_id and a.author_id = auth.uid()))
  with check (public.is_staff() or exists (select 1 from public.articles a where a.id = article_id and a.author_id = auth.uid()));

-- approval comments
create policy approvals_read on public.approval_comments for select
  using (public.is_staff()
    or exists (select 1 from public.articles a where a.id = article_id and a.author_id = auth.uid())
    or exists (select 1 from public.gallery_photos p where p.id = photo_id and p.uploaded_by = auth.uid()));
create policy approvals_insert on public.approval_comments for insert
  with check (public.is_staff() and actor_id = auth.uid());

-- albums: public reads published albums; staff manage
create policy albums_read_public on public.gallery_albums for select using (is_published);
create policy albums_read_staff on public.gallery_albums for select using (public.is_staff());
create policy albums_write on public.gallery_albums for all
  using (public.is_editor() or (public.is_staff() and created_by = auth.uid()))
  with check (public.is_editor() or (public.is_staff() and created_by = auth.uid()));

-- photos: public reads published inside published albums; staff manage
create policy photos_read_public on public.gallery_photos for select
  using (is_published and status = 'published'
    and (album_id is null or exists (select 1 from public.gallery_albums al where al.id = album_id and al.is_published)));
create policy photos_read_staff on public.gallery_photos for select
  using (public.is_staff() or uploaded_by = auth.uid());
create policy photos_insert on public.gallery_photos for insert
  with check (public.is_staff() and uploaded_by = auth.uid());
create policy photos_update on public.gallery_photos for update
  using (public.is_editor() or uploaded_by = auth.uid())
  with check (public.is_editor() or uploaded_by = auth.uid());
create policy photos_delete on public.gallery_photos for delete
  using (public.is_super() or (uploaded_by = auth.uid() and status in ('draft','archived')));

-- announcements: public reads live published; staff manage
create policy announcements_read_public on public.announcements for select
  using (is_published and (starts_at is null or starts_at <= now()) and (expires_at is null or expires_at > now()));
create policy announcements_read_staff on public.announcements for select using (public.is_staff());
create policy announcements_write on public.announcements for all
  using (public.is_editor() or (public.is_staff() and created_by = auth.uid()))
  with check (public.is_editor() or (public.is_staff() and created_by = auth.uid()));

-- enquiries: anon INSERT only (public form); staff editor+ read/update
create policy enquiries_insert_public on public.enquiries for insert
  to anon, authenticated with check (true);
create policy enquiries_read_staff on public.enquiries for select
  using (public.is_editor());
create policy enquiries_update_staff on public.enquiries for update
  using (public.is_editor()) with check (public.is_editor());
create policy enquiries_delete_super on public.enquiries for delete
  using (public.is_super());

-- activity logs: editor+ read; inserts via log_activity() only
create policy activity_read on public.activity_logs for select using (public.is_editor());

-- settings: public read; super only writes
create policy settings_read on public.site_settings for select using (true);
create policy settings_write on public.site_settings for all
  using (public.is_super()) with check (public.is_super());

-- Create the media buckets in Storage → Buckets before using the admin portal:
-- media is private; public-media is public. Both allow JPEG/PNG/WebP up to 8 MB.
-- Reset our storage policies before recreating them on a rerun.
drop policy if exists media_read_staff on storage.objects;
drop policy if exists media_write_own on storage.objects;
drop policy if exists media_update_own on storage.objects;
drop policy if exists media_delete_own on storage.objects;
drop policy if exists publicmedia_read on storage.objects;
drop policy if exists publicmedia_write on storage.objects;
drop policy if exists publicmedia_update on storage.objects;
drop policy if exists publicmedia_delete on storage.objects;

-- private drafts bucket: staff read/write own folder (path = user_id/...)
create policy media_read_staff on storage.objects for select
  using (bucket_id = 'media' and public.is_staff());
create policy media_write_own on storage.objects for insert
  with check (bucket_id = 'media' and public.is_staff() and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_update_own on storage.objects for update
  using (bucket_id = 'media' and public.is_staff() and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_delete_own on storage.objects for delete
  using (bucket_id = 'media' and (public.is_editor() or (storage.foldername(name))[1] = auth.uid()::text));

-- published bucket: public read (enforced by is_published flow in app), staff write
create policy publicmedia_read on storage.objects for select to authenticated
  using (bucket_id = 'public-media' and public.is_editor());
create policy publicmedia_write on storage.objects for insert
  with check (bucket_id = 'public-media' and public.is_editor());
create policy publicmedia_update on storage.objects for update
  using (bucket_id = 'public-media' and public.is_editor());
create policy publicmedia_delete on storage.objects for delete
  using (bucket_id = 'public-media' and public.is_super());

-- ============================================================
-- Hardened workflow rules. These replace the initial broad policies above.
-- ============================================================

alter table public.articles drop constraint if exists articles_status_check;
alter table public.articles add constraint articles_status_check check
  (status in ('draft','submitted','under_review','changes_requested','rejected','approved','published','archived'));
alter table public.gallery_photos drop constraint if exists gallery_photos_status_check;
alter table public.gallery_photos add constraint gallery_photos_status_check check
  (status in ('draft','submitted','changes_requested','rejected','approved','published','archived'));

alter table public.enquiries drop constraint if exists enquiries_name_length;
alter table public.enquiries add constraint enquiries_name_length check (length(trim(name)) between 2 and 100);
alter table public.enquiries drop constraint if exists enquiries_email_length;
alter table public.enquiries add constraint enquiries_email_length check (email is null or length(email) <= 254);
alter table public.enquiries drop constraint if exists enquiries_topic_length;
alter table public.enquiries add constraint enquiries_topic_length check (length(trim(topic)) between 1 and 100);
alter table public.enquiries drop constraint if exists enquiries_message_length;
alter table public.enquiries add constraint enquiries_message_length check (length(trim(message)) between 5 and 4000);

-- Keep role-based workflow rules in the database so a modified browser cannot
-- bypass them by calling the REST API directly.
create or replace function public.guard_article_workflow() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role public.staff_role;
begin
  if tg_op = 'INSERT' and new.author_name is null and new.author_id is not null then
    select coalesce(display_name, email) into new.author_name from public.profiles where id = new.author_id;
  end if;
  if auth.uid() is null or public.is_service_role() then
    if new.status = 'published' and new.published_at is null then new.published_at = now(); end if;
    return new;
  end if;
  v_role := public.my_role();
  if tg_op = 'UPDATE' and new.author_id is distinct from old.author_id then
    raise exception 'Article authorship cannot be changed';
  end if;
  if v_role = 'super_admin' then
    if new.status = 'published' then new.published_at = coalesce(new.published_at, now());
    else new.published_at = null; end if;
    return new;
  end if;
  if v_role = 'editor' then
    if tg_op = 'UPDATE' and new.status <> old.status and not (
      (old.status = 'draft' and new.status in ('submitted','archived')) or
      (old.status = 'submitted' and new.status in ('under_review','approved','changes_requested','rejected')) or
      (old.status = 'under_review' and new.status in ('approved','changes_requested','rejected')) or
      (old.status = 'changes_requested' and new.status in ('submitted','archived')) or
      (old.status = 'rejected' and new.status in ('draft','archived')) or
      (old.status = 'approved' and new.status in ('published','archived','draft')) or
      (old.status = 'published' and new.status in ('approved','archived')) or
      (old.status = 'archived' and new.status in ('draft','approved'))
    ) then raise exception 'This article status change is not allowed in the review workflow'; end if;
    if new.status = 'published' then new.published_at = coalesce(new.published_at, now());
    else new.published_at = null; end if;
    return new;
  end if;
  if v_role <> 'teacher' or new.author_id is distinct from auth.uid() then
    raise exception 'You may only manage your own articles';
  end if;
  if tg_op = 'INSERT' then
    if new.status not in ('draft','submitted') or new.published_at is not null then
      raise exception 'Teachers may save drafts or submit articles for review';
    end if;
  else
    if old.author_id is distinct from new.author_id or old.status not in ('draft','submitted','changes_requested','rejected')
      or new.status not in ('draft','submitted') or new.published_at is distinct from old.published_at then
      raise exception 'This article must be in your editable draft or review state';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_article_workflow on public.articles;
create trigger trg_guard_article_workflow before insert or update on public.articles
  for each row execute function public.guard_article_workflow();

create or replace function public.guard_photo_workflow() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role public.staff_role;
begin
  if auth.uid() is null or public.is_service_role() then return new; end if;
  v_role := public.my_role();
  if tg_op = 'UPDATE' and new.uploaded_by is distinct from old.uploaded_by then
    raise exception 'Photograph ownership cannot be changed';
  end if;
  if new.status = 'published' then
    if tg_op = 'INSERT' and (new.consent_confirmed_at is null or new.consent_confirmed_by is distinct from auth.uid()) then
      raise exception 'Confirm school permission and consent before publishing student photographs';
    elsif tg_op = 'UPDATE' and old.status <> 'published'
      and (new.consent_confirmed_at is null or new.consent_confirmed_by is distinct from auth.uid()) then
      raise exception 'Confirm school permission and consent before publishing student photographs';
    end if;
  end if;
  if v_role = 'super_admin' then return new; end if;
  if v_role = 'editor' then
    if tg_op = 'UPDATE' and new.status <> old.status and not (
      (old.status = 'draft' and new.status in ('submitted','archived')) or
      (old.status = 'submitted' and new.status in ('approved','changes_requested','rejected')) or
      (old.status = 'approved' and new.status in ('published','submitted','archived')) or
      (old.status = 'published' and new.status in ('approved','submitted','archived')) or
      (old.status in ('changes_requested','rejected','archived') and new.status = 'draft')
    ) then raise exception 'This photograph status change is not allowed in the review workflow'; end if;
    return new;
  end if;
  if v_role <> 'teacher' or new.uploaded_by is distinct from auth.uid() then
    raise exception 'You may only manage your own photographs';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.is_published then
      raise exception 'Photographs must begin as private drafts';
    end if;
    if new.source_path is null then new.source_path = new.storage_path; end if;
  else
    if old.uploaded_by is distinct from new.uploaded_by
      or old.status not in ('draft','submitted','changes_requested','rejected','archived')
      or new.status not in ('draft','submitted','archived') or new.is_published
      or new.storage_path !~ ('^' || auth.uid()::text || '/[^/]+$')
      or new.source_path !~ ('^' || auth.uid()::text || '/[^/]+$') then
      raise exception 'Only your private draft photographs can be edited or submitted';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_photo_workflow on public.gallery_photos;
create trigger trg_guard_photo_workflow before insert or update on public.gallery_photos
  for each row execute function public.guard_photo_workflow();

create or replace function public.guard_album_workflow() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role public.staff_role;
begin
  if auth.uid() is null or public.is_service_role() then return new; end if;
  v_role := public.my_role();
  if tg_op = 'UPDATE' and new.created_by is distinct from old.created_by then
    raise exception 'Album ownership cannot be changed';
  end if;
  if v_role in ('super_admin','editor') then return new; end if;
  if v_role <> 'teacher' or new.created_by is distinct from auth.uid() or new.is_published then
    raise exception 'Teachers may only manage their own unpublished albums';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_album_workflow on public.gallery_albums;
create trigger trg_guard_album_workflow before insert or update on public.gallery_albums
  for each row execute function public.guard_album_workflow();

create or replace function public.guard_announcement_workflow() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role public.staff_role;
begin
  if auth.uid() is null or public.is_service_role() then return new; end if;
  v_role := public.my_role();
  if tg_op = 'UPDATE' and new.created_by is distinct from old.created_by then
    raise exception 'Announcement ownership cannot be changed';
  end if;
  if v_role in ('super_admin','editor') then return new; end if;
  if v_role <> 'teacher' or new.created_by is distinct from auth.uid() or new.is_published then
    raise exception 'Teachers may only manage their own unpublished announcements';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_announcement_workflow on public.announcements;
create trigger trg_guard_announcement_workflow before insert or update on public.announcements
  for each row execute function public.guard_announcement_workflow();

create or replace function public.guard_approval_action() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_owner uuid;
begin
  if new.actor_id is distinct from auth.uid() or not public.is_staff() then
    raise exception 'Only signed-in staff may add review activity';
  end if;
  if new.article_id is not null then
    select author_id into v_owner from public.articles where id = new.article_id;
  else
    select uploaded_by into v_owner from public.gallery_photos where id = new.photo_id;
  end if;
  if public.my_role() = 'teacher' and (v_owner is distinct from auth.uid() or new.action not in ('submitted','comment')) then
    raise exception 'Teachers may only submit their own content or add a comment';
  end if;
  if public.is_editor() and new.action = 'submitted' and v_owner is distinct from auth.uid() then
    raise exception 'Submission records must belong to the submitting author';
  end if;
  if public.my_role() = 'teacher' and new.action = 'submitted' then
    insert into public.notifications(recipient_id, message, href)
      select id, 'A new content submission is ready for review.', 'approvals.html'
      from public.profiles where role in ('super_admin','editor') and is_active;
  elsif v_owner is not null and v_owner <> auth.uid() then
    insert into public.notifications(recipient_id, message, href)
      values (v_owner, 'Your content review status was updated: ' || replace(new.action, '_', ' ') || '.',
        case when new.article_id is not null then 'articles.html' else 'gallery.html' end);
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_approval_action on public.approval_comments;
create trigger trg_guard_approval_action before insert on public.approval_comments
  for each row execute function public.guard_approval_action();

-- Replace earlier policies with least-privilege rules.
drop policy if exists profiles_read on public.profiles;
drop policy if exists profiles_update_super on public.profiles;
drop policy if exists profiles_update_own_name on public.profiles;
create policy profiles_read on public.profiles for select to authenticated using (public.is_active_user());
create policy profiles_update_super on public.profiles for update to authenticated
  using (public.is_super()) with check (public.is_super());
create policy profiles_update_own_name on public.profiles for update to authenticated
  using (id = auth.uid() and public.is_active_user()) with check (id = auth.uid() and public.is_active_user());

drop policy if exists articles_read_public on public.articles;
drop policy if exists articles_read_staff on public.articles;
drop policy if exists articles_insert on public.articles;
drop policy if exists articles_update on public.articles;
drop policy if exists articles_delete on public.articles;
create policy articles_read_public on public.articles for select to anon, authenticated using (status = 'published');
create policy articles_read_staff on public.articles for select to authenticated
  using (public.is_editor() or author_id = auth.uid());
create policy articles_insert on public.articles for insert to authenticated
  with check (public.is_staff() and author_id = auth.uid()
    and (public.is_editor() or status in ('draft','submitted')));
create policy articles_update on public.articles for update to authenticated
  using (public.is_editor() or (author_id = auth.uid() and status in ('draft','submitted','changes_requested','rejected')))
  with check (public.is_editor() or (author_id = auth.uid() and status in ('draft','submitted')));
create policy articles_delete on public.articles for delete to authenticated
  using (public.is_editor() or (author_id = auth.uid() and status in ('draft','rejected','archived')));

drop policy if exists revisions_all on public.article_revisions;
create policy revisions_read on public.article_revisions for select to authenticated
  using (public.is_editor() or exists (select 1 from public.articles a where a.id = article_id and a.author_id = auth.uid()));
create policy revisions_insert on public.article_revisions for insert to authenticated
  with check (edited_by = auth.uid() and (public.is_editor()
    or exists (select 1 from public.articles a where a.id = article_id and a.author_id = auth.uid())));

drop policy if exists approvals_read on public.approval_comments;
drop policy if exists approvals_insert on public.approval_comments;
create policy approvals_read on public.approval_comments for select to authenticated
  using (public.is_editor()
    or exists (select 1 from public.articles a where a.id = article_id and a.author_id = auth.uid())
    or exists (select 1 from public.gallery_photos p where p.id = photo_id and p.uploaded_by = auth.uid()));
create policy approvals_insert on public.approval_comments for insert to authenticated
  with check (public.is_staff() and actor_id = auth.uid());

drop policy if exists albums_read_public on public.gallery_albums;
drop policy if exists albums_read_staff on public.gallery_albums;
drop policy if exists albums_write on public.gallery_albums;
create policy albums_read_public on public.gallery_albums for select to anon, authenticated using (is_published);
create policy albums_read_staff on public.gallery_albums for select to authenticated using (public.is_active_user());
create policy albums_insert on public.gallery_albums for insert to authenticated
  with check (public.is_staff() and created_by = auth.uid() and (public.is_editor() or not is_published));
create policy albums_update on public.gallery_albums for update to authenticated
  using (public.is_editor() or (created_by = auth.uid() and not is_published))
  with check (public.is_editor() or (created_by = auth.uid() and not is_published));
create policy albums_delete on public.gallery_albums for delete to authenticated
  using (public.is_editor() or (created_by = auth.uid() and not is_published));

drop policy if exists photos_read_public on public.gallery_photos;
drop policy if exists photos_read_staff on public.gallery_photos;
drop policy if exists photos_insert on public.gallery_photos;
drop policy if exists photos_update on public.gallery_photos;
drop policy if exists photos_delete on public.gallery_photos;
create policy photos_read_public on public.gallery_photos for select to anon, authenticated
  using (is_published and status = 'published'
    and (album_id is null or exists (select 1 from public.gallery_albums al where al.id = album_id and al.is_published)));
create policy photos_read_staff on public.gallery_photos for select to authenticated
  using (public.is_editor() or uploaded_by = auth.uid());
create policy photos_insert on public.gallery_photos for insert to authenticated
  with check (public.is_staff() and uploaded_by = auth.uid()
    and (public.is_editor() or (status = 'draft' and not is_published)));
create policy photos_update on public.gallery_photos for update to authenticated
  using (public.is_editor() or (uploaded_by = auth.uid() and status in ('draft','submitted','changes_requested','rejected','archived')))
  with check (public.is_editor() or (uploaded_by = auth.uid() and status in ('draft','submitted','archived') and not is_published));
create policy photos_delete on public.gallery_photos for delete to authenticated
  using (public.is_editor() or (uploaded_by = auth.uid() and status in ('draft','rejected','archived')));

drop policy if exists announcements_read_public on public.announcements;
drop policy if exists announcements_read_staff on public.announcements;
drop policy if exists announcements_write on public.announcements;
create policy announcements_read_public on public.announcements for select to anon, authenticated
  using (is_published and (starts_at is null or starts_at <= now()) and (expires_at is null or expires_at > now()));
create policy announcements_read_staff on public.announcements for select to authenticated using (public.is_active_user());
create policy announcements_insert on public.announcements for insert to authenticated
  with check (public.is_staff() and created_by = auth.uid() and (public.is_editor() or not is_published));
create policy announcements_update on public.announcements for update to authenticated
  using (public.is_editor() or (created_by = auth.uid() and not is_published))
  with check (public.is_editor() or (created_by = auth.uid() and not is_published));
create policy announcements_delete on public.announcements for delete to authenticated
  using (public.is_editor() or (created_by = auth.uid() and not is_published));

drop policy if exists enquiries_insert_public on public.enquiries;
drop policy if exists enquiries_read_staff on public.enquiries;
drop policy if exists enquiries_update_staff on public.enquiries;
drop policy if exists enquiries_delete_super on public.enquiries;
-- Public writes go through the rate-limited submit-enquiry Edge Function.
create policy enquiries_read_staff on public.enquiries for select to authenticated using (public.is_editor());
create policy enquiries_update_staff on public.enquiries for update to authenticated
  using (public.is_editor()) with check (public.is_editor());
create policy enquiries_delete_super on public.enquiries for delete to authenticated using (public.is_super());

drop policy if exists activity_read on public.activity_logs;
create policy activity_read on public.activity_logs for select to authenticated using (public.is_editor());
drop policy if exists settings_read on public.site_settings;
drop policy if exists settings_write on public.site_settings;
create policy settings_read on public.site_settings for select to anon, authenticated using (true);
create policy settings_write on public.site_settings for all to authenticated
  using (public.is_super()) with check (public.is_super());

create policy notifications_read_own on public.notifications for select to authenticated
  using (recipient_id = auth.uid() and public.is_active_user());
create policy notifications_update_own on public.notifications for update to authenticated
  using (recipient_id = auth.uid() and public.is_active_user())
  with check (recipient_id = auth.uid() and public.is_active_user());

-- Only the Edge Function's service key can consume the server-side limit.
create or replace function public.consume_enquiry_rate_limit(p_ip_hash text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if not public.is_service_role() or p_ip_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Not authorised';
  end if;
  delete from public.enquiry_rate_limits where window_started_at < now() - interval '2 days';
  insert into public.enquiry_rate_limits(ip_hash, window_started_at, request_count)
  values (p_ip_hash, now(), 1)
  on conflict (ip_hash) do update set
    window_started_at = case when public.enquiry_rate_limits.window_started_at < now() - interval '1 hour' then now() else public.enquiry_rate_limits.window_started_at end,
    request_count = case when public.enquiry_rate_limits.window_started_at < now() - interval '1 hour' then 1 else public.enquiry_rate_limits.request_count + 1 end
  returning request_count into v_count;
  return v_count <= 5;
end $$;

-- Activity logs are writable through this authenticated, actor-bound function.
create or replace function public.log_activity(p_action text, p_entity text, p_entity_id text, p_details jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() or length(coalesce(p_action,'')) > 80 then raise exception 'Not authorised'; end if;
  insert into public.activity_logs(actor_id, actor_email, action, entity, entity_id, details)
  values (auth.uid(), (select email from public.profiles where id = auth.uid()), p_action,
    left(p_entity, 80), left(p_entity_id, 120), coalesce(p_details, '{}'::jsonb));
end $$;

-- Explicit API grants: RLS is backed by table and column privileges.
revoke all on public.profiles, public.articles, public.article_revisions, public.approval_comments,
  public.gallery_albums, public.gallery_photos, public.announcements, public.enquiries,
  public.activity_logs, public.site_settings, public.notifications, public.enquiry_rate_limits
  from anon, authenticated;
grant select on public.articles, public.gallery_albums, public.gallery_photos, public.announcements,
  public.site_settings to anon;
grant insert (name, phone, email, topic, message) on public.enquiries to anon;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.articles, public.gallery_albums, public.gallery_photos,
  public.announcements to authenticated;
grant select, insert on public.article_revisions, public.approval_comments to authenticated;
grant select, update, delete on public.enquiries to authenticated;
grant select on public.activity_logs to authenticated;
grant select, insert, update, delete on public.site_settings to authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.my_role(), public.is_super(), public.is_editor(), public.is_staff(),
  public.is_active_user(), public.log_activity(text,text,text,jsonb) to authenticated;
revoke all on function public.consume_enquiry_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_enquiry_rate_limit(text) to service_role;
revoke all on public.enquiry_rate_limits from public, anon, authenticated;

-- Private originals live in a per-user folder. Only published objects belong
-- in the public bucket; the editor tools remove copies when content is hidden.
drop policy if exists media_read_staff on storage.objects;
drop policy if exists media_write_own on storage.objects;
drop policy if exists media_update_own on storage.objects;
drop policy if exists media_delete_own on storage.objects;
drop policy if exists publicmedia_read on storage.objects;
drop policy if exists publicmedia_write on storage.objects;
drop policy if exists publicmedia_update on storage.objects;
drop policy if exists publicmedia_delete on storage.objects;
create policy media_read_staff on storage.objects for select to authenticated
  using (bucket_id = 'media' and (public.is_editor() or (public.is_staff() and (storage.foldername(name))[1] = auth.uid()::text)));
create policy media_write_own on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.is_staff() and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_update_own on storage.objects for update to authenticated
  using (bucket_id = 'media' and public.is_staff() and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'media' and public.is_staff() and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (public.is_editor() or (public.is_staff() and (storage.foldername(name))[1] = auth.uid()::text)));
create policy publicmedia_read on storage.objects for select to authenticated
  using (bucket_id = 'public-media' and public.is_editor());
create policy publicmedia_write on storage.objects for insert to authenticated
  with check (bucket_id = 'public-media' and public.is_editor());
create policy publicmedia_update on storage.objects for update to authenticated
  using (bucket_id = 'public-media' and public.is_editor()) with check (bucket_id = 'public-media' and public.is_editor());
create policy publicmedia_delete on storage.objects for delete to authenticated
  using (bucket_id = 'public-media' and public.is_editor());
