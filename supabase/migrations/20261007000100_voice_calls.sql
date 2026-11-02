-- Live call signaling is server-owned. No client role can read or mutate it directly.
create table public.voice_calls (
  id uuid primary key default gen_random_uuid(),
  supplier_business_id uuid not null references public.businesses(id),
  retailer_business_id uuid not null references public.businesses(id),
  room_id text not null unique,
  status text not null default 'ringing' check (status in ('ringing','active','declined','missed','ended','failed')),
  supplier_consent_at timestamptz,
  retailer_consent_at timestamptz,
  recording_status text not null default 'none' check (recording_status in ('none','starting','recording','stopping','processing','ready','failed')),
  recording_error text,
  transcript text,
  extracted_order jsonb,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check (supplier_business_id <> retailer_business_id)
);
create index voice_calls_supplier_idx on public.voice_calls(supplier_business_id, created_at desc);
create index voice_calls_retailer_idx on public.voice_calls(retailer_business_id, created_at desc);
create index voice_calls_open_idx on public.voice_calls(status) where status in ('ringing','active');
create trigger voice_calls_updated_at before update on public.voice_calls
for each row execute function public.set_updated_at();
alter table public.voice_calls enable row level security;
revoke all on public.voice_calls from anon, authenticated;

create table public.call_push_tokens (
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null,
  platform text not null check (platform in ('android','ios')),
  updated_at timestamptz not null default now(),
  primary key (user_id, token)
);
create index call_push_tokens_user_idx on public.call_push_tokens(user_id);
alter table public.call_push_tokens enable row level security;
revoke all on public.call_push_tokens from anon, authenticated;
