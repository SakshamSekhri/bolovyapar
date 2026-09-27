# BoloVyapar

Milestone 1 foundation for a mobile-first supplier and retailer platform. The repository contains an Expo React Native app, an Express TypeScript API, and a Supabase migration. Authentication, orders, billing, AI, and calling belong to later milestones and are not active yet.

## Requirements

- Node.js 22.13.0 or newer (or 20.19.4 or newer) and npm 10 or newer
- Android emulator, physical Android device with Expo Go, or a modern desktop browser
- A Supabase project to complete the database connection check

## Local setup

1. Run `npm install` in the repository root.
2. Create a Supabase project. Keep its project ref and database password available locally.
3. From the repository root, run `npx supabase login`, `npx supabase link --project-ref YOUR_PROJECT_REF`, `npx supabase db push --dry-run`, then `npx supabase db push`. Review the dry-run output before applying it. This applies `supabase/migrations/20260927000100_foundation.sql` and records migration history. Do not apply this same migration separately in the hosted SQL Editor.
4. Copy the backend entries from `.env.example` to `backend/.env` and the mobile entries to `mobile/.env`.
5. In Supabase **Connect**, copy the **Session pooler** PostgreSQL connection string into `backend/.env` as `DATABASE_URL`. Replace its password placeholder with the database password, URL-encoding special characters if needed. Keep this file private. The backend verifies the pooler's TLS certificate using the bundled Supabase root CA.
6. In Supabase **Connect** or **Settings → API Keys**, copy the project URL and **publishable** key into `mobile/.env`. Never put the database URL, secret key, or provider secrets in the mobile environment.
7. Run `npm run dev:api` in one terminal. Run `npm run dev:mobile` for Expo Go or `npm run dev:web` for a browser in another terminal.
8. Open **Check connections**. In a browser on the same computer as the API, use `http://localhost:4000`. For a phone, use your computer's LAN URL such as `http://192.168.1.10:4000`; the phone and computer must be on the same network.

The Android emulator uses `10.0.2.2` to reach the computer's local API. The app automatically uses that address when `EXPO_PUBLIC_API_URL` is set to `http://localhost:4000` or `http://127.0.0.1:4000` on Android. A physical phone still needs the computer's LAN address.

The foundation UI adapts from narrow phones to tablets and desktop browser windows. Rotation is enabled. Short landscape screens use a scrolling layout, and wide screens place setup information beside the main content. Native-only features in later milestones will need matching browser implementations if web remains a supported target.

On this Windows workspace, use `& .\scripts\dev-on-e.ps1 -Target api` in one PowerShell terminal. In another, use `-Target web` for the browser, `-Target mobile` for Expo, or `-Target android` to start the E: Android emulator and open the app in Expo Go. The Android command uses port 8082 so it can run beside the web server. The script uses the Node.js 24 ZIP under `.tools` and keeps the Android SDK, emulator data, npm, Expo, DotSlash, and temporary caches inside this E: workspace. ADB itself requires two small authentication key files in `C:\Users\dell\.android` on Windows; all other project files stay on E:.

The API responds at `GET /api/health`. `GET /api/health/db` returns 200 when PostgreSQL responds to a query; it returns 503 when `DATABASE_URL` is missing or the connection fails. The mobile connection screen reports both states separately. A hosted Supabase database cannot be verified until credentials are provided.

The foundation migration creates `profiles`, `businesses`, and `retailer_links` with row level security enabled. They intentionally have no client policies yet; Milestone 2 will add secure onboarding and access policies.

## Checks

Run `npm run typecheck`, `npm run lint`, and `npm test` from the root. `npm run build -w backend` creates the production API build; run it with `npm run start -w backend` after setting the backend environment.

## Layout

- `mobile/src/screens` — app screens and navigation destinations
- `mobile/src/components` and `mobile/src/theme` — reusable UI and design tokens
- `mobile/src/services` and `mobile/src/hooks` — API clients and responsive hooks
- `backend/src/routes` — HTTP route declarations
- `backend/src/controllers` — request and response handling
- `backend/src/services` — application logic
- `backend/src/config` — environment validation and logging
- `backend/src/database` — PostgreSQL connection
- `supabase/migrations` — versioned SQL changes

Future milestones will add feature-specific modules and business rules as those features are implemented.
