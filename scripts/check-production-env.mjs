import { existsSync } from 'node:fs';

const required = [
  'DATABASE_URL', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'CORS_ORIGIN',
  'GROQ_API_KEY', 'SARVAM_API_KEY', 'LIVEKIT_URL', 'LIVEKIT_API_KEY',
  'LIVEKIT_API_SECRET',
  'CALL_RECORDING_S3_ENDPOINT', 'CALL_RECORDING_S3_REGION', 'CALL_RECORDING_S3_BUCKET',
  'CALL_RECORDING_S3_ACCESS_KEY', 'CALL_RECORDING_S3_SECRET_KEY'
];
const missing = required.filter((name) => !process.env[name]?.trim());
if (!process.env.FIREBASE_SERVICE_ACCOUNT_FILE && !process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
  missing.push('Firebase service account');
if (process.env.DATABASE_SSL !== 'true') missing.push('DATABASE_SSL=true');
if (process.env.FIREBASE_SERVICE_ACCOUNT_FILE &&
    !existsSync(process.env.FIREBASE_SERVICE_ACCOUNT_FILE)) missing.push('Firebase secret file');
if (missing.length) {
  console.error(`Production configuration incomplete: ${missing.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('Production configuration present; database health is checked separately.');
}
