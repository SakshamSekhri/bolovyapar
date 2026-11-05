-- Call audio stays private only while the supplier reviews a consented draft.
alter table public.voice_calls
  add column audio_retained_until timestamptz,
  add column recording_egress_ids text[] not null default '{}',
  add column review_order_id uuid references public.orders(id) on delete set null;
create index voice_calls_audio_expiry_idx on public.voice_calls(audio_retained_until)
  where audio_retained_until is not null;
create index voice_calls_review_order_idx on public.voice_calls(review_order_id)
  where review_order_id is not null;
