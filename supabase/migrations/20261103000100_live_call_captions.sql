-- Both callers opt in independently before live audio is sent to speech recognition.
alter table public.voice_calls
  add column supplier_captions_consent_at timestamptz,
  add column retailer_captions_consent_at timestamptz,
  add column captions_status text not null default 'none'
    check (captions_status in ('none', 'starting', 'active', 'stopped', 'failed')),
  add column captions_dispatch_id text;
