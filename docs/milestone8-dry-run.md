# Milestone 8 dry run and launch gate

This phase uses synthetic names, products and orders. Do not enter a real retailer's personal details or record a real call until the supplier and retailer have agreed to the pilot. The phone check and live pilot remain open until participants are available.

## Dry-run order set

1. Create two test retailer accounts and one test supplier account. Keep them separate from real business records.
2. Quote and save a draft containing 5 units at ₹1,000; check ₹5,000 before discount. Add 10% discount and checked GST, then compare every line and grand total to a hand calculation in paise.
3. Confirm the order, view its confirmation PDF and QR link, then issue the tax invoice separately. Check invoice number, seller and buyer details, HSN, tax split, totals, and PDF before sharing.
4. Repeat with an out-of-inventory one-off product, 250 g priced per kg, 1.5 L priced per litre, and four explicitly one-litre bottles. Check display units and stock behaviour.
5. Try unclear speech, missing price, duplicate product names and a mismatched rate unit. The app should require supplier review instead of inventing a price or confirming an uncertain item.
6. Try a noisy synthetic recording through Whisper and Sarvam fallback. Compare transcript, item names, quantities, rates and the final editable order to a written reference.
7. Disconnect the network while recording a payment and dispatch update, reconnect, then retry. Check that a repeated idempotency key creates one record and that conflicts stay visible for review.
8. With both test parties, verify calling, decline, missed calls, no-recording without both consents, consent withdrawal, draft after a consented call, and audio deletion. Use synthetic or expressly consented speech only.
9. Sign in as an unrelated account and verify it cannot read supplier drafts, invoices, deliveries, calls or payment records. Check the PDF share destinations before sending anything.

Record results in `docs/pilot-metrics.csv`. Use random case IDs and avoid names, phone numbers, raw audio and full transcripts in that file. For each case, record the written reference values, number of corrected fields, order completion time, billing difference in paise, call outcome and any failure. A dry-run pass requires no unexplained billing differences, no cross-account access, no duplicate payment or dispatch, and all uncertain AI fields visibly reviewable.

## Operational checks

- Verify `/api/health/db` returns HTTP 200 and inspect API logs for 5xx, voice failures, stalled call drafts and failed audio cleanup. Logs must not contain bearer tokens or provider keys.
- Run the E: backup script, check the SHA-256 manifest, and test a restore into an isolated database before relying on a backup. Keep a protected copy away from this laptop.
- Before a public deployment, rotate the provider keys previously shared in chat and put the replacements only in the host's secret settings. Configure the Firebase Admin JSON as a secret file. Update Supabase OAuth redirect URLs and Google OAuth origins to the actual HTTPS app URL.
- The Blueprint expects a Render secret file named `firebase-service-account.json`, available at `/etc/secrets/firebase-service-account.json`. Set the web `EXPO_PUBLIC_API_URL` to the HTTPS API address and the API `CORS_ORIGIN` to the HTTPS web address; then build both services. Never put provider secrets in `EXPO_PUBLIC_*` variables.
- The Render Blueprint is a dry-run template. Its free API service can sleep after inactivity, which interrupts the in-process call draft worker. Use an always-on service or move call processing into a durable worker before a real pilot.
- Review invoice fields, tax rates, privacy notice, data retention and recording consent with qualified Indian tax and privacy advisers for the actual business. The app does not make a legal compliance guarantee.
- Use the official [CBIC tax invoice rules](https://cbic-gst.gov.in/gst-invoice-rules.html) and [MeitY Digital Personal Data Protection Rules, 2025](https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf) as the review starting point.
- Device caches currently contain unencrypted business data. Use only controlled test devices for the dry run; encryption or a server-only cache policy is a release blocker for shared production devices.
- The production dependency audit has no critical finding after compatible patches. Its remaining high findings trace to Expo CLI's Zod 3 dependency; check again when Expo publishes a compatible fix. Keep build inputs trusted and avoid running the CLI on untrusted project files.

## Live pilot gate

When the supplier and 5–10 retailers agree, run the same cases on a real Android phone with their normal network conditions. Obtain recording consent per call. Track time to create a bill, corrected voice fields, billing differences, call completion, retries and daily use over multiple days. Fix every critical billing, access, data-loss or call-consent defect before calling Milestone 8 complete.
