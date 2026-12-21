-- EMPLONIX Phase 1 additions. Run after 001. Safe to re-run. Existing tables are not changed except two new columns noted below.
alter table public.consultation_requests add column if not exists notified_at timestamptz, add column if not exists notify_error text;
alter table public.employee_permissions add column if not exists monthly_limit numeric check (monthly_limit is null or monthly_limit >= 0);

create table if not exists public.activity_log(
  id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
  actor uuid references auth.users(id) on delete set null, action text not null, target text);
create index if not exists activity_log_created on public.activity_log (created_at desc);

-- Used by the Security employee in a later phase. Empty until that employee is built.
create table if not exists public.security_events(
  id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(),
  account_id uuid references public.customer_accounts(id) on delete cascade,
  kind text not null, risk_level text not null check (risk_level in ('low','medium','high','critical')),
  status text not null default 'open' check (status in ('open','reviewed','dismissed')),
  summary text not null, details jsonb, recommended_action text);
create index if not exists security_events_status_created on public.security_events (status, created_at desc);

alter table public.activity_log enable row level security;
alter table public.security_events enable row level security;
revoke all on public.activity_log, public.security_events from anon, authenticated;  -- server (service role) only
