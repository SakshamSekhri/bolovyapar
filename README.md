# BoloVyapar

Mobile-first supplier and retailer platform. Milestone 1 provides the Expo app, Express API, and Supabase foundation. Milestone 2 adds Supabase Auth, business onboarding, protected profiles, and retailer connections. Products, orders, billing, AI, and calling belong to later milestones.

## Requirements

- Node.js 22.13.0 or newer (or 20.19.4 or newer) and npm 10 or newer
- Android development build or emulator for OAuth and email links, or a modern desktop browser. Expo Go supports basic email sign-in.
- A Supabase project to complete the database connection check

## Local setup

1. Run `npm install` in the repository root.
2. Create a Supabase project. Keep its project ref and database password available locally.
3. From the repository root, run `npx supabase login`, `npx supabase link --project-ref YOUR_PROJECT_REF`, `npx supabase db push --dry-run`, then `npx supabase db push`. Review the dry-run output before applying it. This applies the versioned migrations in `supabase/migrations` and records their history. Do not apply the same migration separately in the hosted SQL Editor.
4. Copy the backend entries from `.env.example` to `backend/.env` and the mobile entries to `mobile/.env`.
5. In Supabase **Connect**, copy the **Session pooler** PostgreSQL connection string into `backend/.env` as `DATABASE_URL`. Replace its password placeholder with the database password, URL-encoding special characters if needed. Keep this file private. The backend verifies the pooler's TLS certificate using the bundled Supabase root CA.
6. In Supabase **Connect** or **Settings → API Keys**, copy the project URL and **publishable** key into `mobile/.env`. Never put the database URL, secret key, or provider secrets in the mobile environment.
   Copy the same **public** project URL and publishable key to `backend/.env` as `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. The API uses them to verify bearer tokens with Supabase Auth and to issue RLS-scoped data requests.
7. Run `npm run dev:api` in one terminal. Run `npm run dev:mobile` for Expo Go or `npm run dev:web` for a browser in another terminal.
8. Sign in, complete business onboarding, then open **Check API and database connection** from the dashboard. In a browser on the same computer as the API, use `http://localhost:4000`. For a phone, use your computer's LAN URL such as `http://192.168.1.10:4000`; the phone and computer must be on the same network.

The Android emulator uses `10.0.2.2` to reach the computer's local API. The app automatically uses that address when `EXPO_PUBLIC_API_URL` is set to `http://localhost:4000` or `http://127.0.0.1:4000` on Android. A physical phone still needs the computer's LAN address.

The foundation UI adapts from narrow phones to tablets and desktop browser windows. Rotation is enabled. Short landscape screens use a scrolling layout, and wide screens place setup information beside the main content. Native-only features in later milestones will need matching browser implementations if web remains a supported target.

On this Windows workspace, use `& .\scripts\dev-on-e.ps1 -Target api` in one PowerShell terminal. In another, use `-Target web` for the browser, `-Target android` to start the E: Android emulator and Expo, or `-Target android-build` to compile and install the native development client. The Android command uses port 8082 and ADB reverse forwarding so VPN adapter changes do not break local loading. The script uses the Node.js 24 ZIP under `.tools` and keeps the Android SDK, emulator data, Gradle, npm, Expo, DotSlash, and temporary caches inside this E: workspace. ADB itself requires two small authentication key files in `C:\Users\dell\.android` on Windows; all other project files stay on E:.

## Milestone 2 authentication setup

1. In Supabase **Authentication → Providers → Email**, keep email/password sign-in and **Confirm email** enabled. Confirmation and password recovery links return to the app through its `bolovyapar` URL scheme; use an Android development build for these links. Expo Go can sign in an already verified email account but cannot handle this app's custom scheme. The web app can receive links at `http://localhost:8081` during local development.
2. In Supabase **Authentication → URL Configuration**, set the local Site URL to `http://localhost:8081` and add redirect URLs `http://localhost:8081/**` and `bolovyapar://**`. Add the real deployed web URL before launch. Keep redirect rules narrower in production.
3. In Google Cloud **Google Auth Platform**, configure the consent screen and create an OAuth client of type **Web application**. Use `http://localhost:8081` as an authorized JavaScript origin for local web testing. Use `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback` as its authorized redirect URI.
4. In Supabase **Authentication → Providers → Google**, enable Google and enter that Web client's ID and secret directly in the dashboard. Never paste the secret into `mobile/.env`, `backend/.env`, or Git. Add your Google test users in Google Auth Platform while the consent screen is in testing mode. Manual linking of a different Google email also requires enabling Supabase's manual identity linking setting; verified matching emails are linked automatically by Supabase Auth.
5. Rebuild the native development client after changing native app configuration: `& .\scripts\dev-on-e.ps1 -Target android-build`. Start the API and app with `-Target api` and `-Target android`. Open confirmation or recovery emails on the same device that began the flow. The development build registers `bolovyapar://auth/callback` through Expo's URI scheme.

Each account creates one supplier **or** retailer business. The role and owner cannot be changed after onboarding. A retailer can share its business ID; a supplier requests a connection with that ID, and the retailer accepts or declines it. The supplier cannot read the retailer's private details until acceptance. RLS protects profiles, businesses, and links even if a client calls Supabase directly.

The API responds at `GET /api/health`. `GET /api/health/db` returns 200 when PostgreSQL responds to a query; it returns 503 when `DATABASE_URL` is missing or the connection fails. The mobile connection screen reports both states separately. A hosted Supabase database cannot be verified until credentials are provided.

The foundation migration creates `profiles`, `businesses`, and `retailer_links`. Milestone 2 migrations add authenticated onboarding, access policies, role protection, and scoped relationship functions.

## Checks

Run `npm run typecheck`, `npm run lint`, and `npm test` from the root. With a configured `backend/.env`, `npm run verify:auth-db` checks RLS and onboarding on the live database using temporary rows in a rolled-back transaction. `npm run build -w backend` creates the production API build; run it with `npm run start -w backend` after setting the backend environment.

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
