-- ============================================================
-- MEMBER ACTIONS: one row per tap, link click or "seen" moment on a
-- member's group page, plus clicks on tracked links in emails.
-- Answers "who did what after this week's emails".
--
--   action  short snake_case name, e.g. recipe_opened, rsvp_in, tab_month
--   target  what it was about (a kit id, a link's host, a button label)
--   source  which email or link brought them (kit_email, rsvp_email, …)
--   meta    small extra details (jsonb)
--
-- Purely additive. member_id has no FK on purpose (see 004, 007).
-- ============================================================

create table if not exists member_actions (
  id          bigint generated always as identity primary key,
  group_id    uuid not null references groups(id) on delete cascade,
  member_id   uuid not null,
  action      text not null,
  target      text,
  source      text,
  meta        jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists member_actions_group_time on member_actions (group_id, created_at desc);
create index if not exists member_actions_member_time on member_actions (member_id, created_at desc);

alter table member_actions enable row level security;
create policy "server access" on member_actions for all using (true) with check (true);
