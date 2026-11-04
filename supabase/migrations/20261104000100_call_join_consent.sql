-- Keep explicit audio-call agreement separate from optional recording and captions.
alter table public.voice_calls
  add column supplier_call_consent_at timestamptz,
  add column retailer_call_consent_at timestamptz;
