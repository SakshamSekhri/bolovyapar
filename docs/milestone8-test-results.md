# Milestone 8 verification — 3 November 2026

## Passed in the local dry run

- Backend unit and loopback API suite: 37 passed, 0 failed.
- Supabase authentication, tenant RLS and onboarding checks: passed, with test rows rolled back.
- Supabase commerce schema/RLS/immutability check: passed, with test rows rolled back.
- Supplier/retailer API integration: quotes, one-off lines, PDFs, in-app delivery, stock, payments and dispatch passed. Retried payment and dispatch keys created one record each; changed payloads with the same keys returned a conflict. Test rows were rolled back.
- Synthetic voice integration: consent gate, live Whisper-first transcription, Sarvam fallback, extraction, empty-catalog pricing and quote mismatch rollback passed. Test rows were rolled back.
- Backend and mobile TypeScript and lint checks: passed. Web export: passed.
- Android x86_64 debug build: succeeded and installed on the E: emulator. The app bundled and displayed its native sign-in screen. This does not prove a signed-in real-phone flow.
- E: Supabase backup `backups/bolovyapar-20261102T202453Z.dump`: SHA-256 matches its manifest and `pg_restore --list` reads 606 archive lines. A full isolated restore was not performed.
- Logging redacts bearer Authorization and Cookie headers. The source package excludes `.env`, Firebase private files, generated Android folders and caches.
- npm dependency audit after compatible patches: 0 critical, 3 high, 20 moderate, 2 low across all dependencies. The three high findings are from Expo CLI and its Zod 3 dependency; the latest checked Expo 57 CLI still declares Zod 3.

## Open release gates

- Samsung S24 FE real-device test was unavailable this session; voice, Google sign-in, calls, sharing and offline recovery still need a current physical-device run.
- The supplier and 5–10 retailers have not agreed to a live pilot. Use `docs/milestone8-dry-run.md` until they do.
- No hosted deployment or signed release build has been made. The checkout has no Git remote and its saved GitHub CLI login is invalid. `render.yaml` is prepared for a dry-run preview; the free API plan sleeps while idle and cannot support reliable unattended call-draft processing.
- Refresh/rotate the provider keys previously shared in chat before a public deployment. Add secrets to the host dashboard and update OAuth HTTPS origins and redirects.
- Perform an isolated backup restore, resolve the unencrypted device cache policy for shared devices, review the remaining dependency advisories, and obtain tax/privacy review for the actual supplier business before a live launch.

All project outputs for this dry run were written under `E:\bolovypar`.
