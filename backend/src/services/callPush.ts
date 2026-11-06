import { readFileSync } from 'node:fs';
import { createSign } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { pool } from '../database/pool.js';

const accountSchema = z.object({ project_id: z.string(), client_email: z.email(), private_key: z.string() });
let cached: { token: string; until: number } | null = null;
export function pushConfigured() {
  return Boolean(env.FIREBASE_SERVICE_ACCOUNT_JSON || env.FIREBASE_SERVICE_ACCOUNT_FILE);
}
function serviceAccount() {
  const json = env.FIREBASE_SERVICE_ACCOUNT_JSON ?? (env.FIREBASE_SERVICE_ACCOUNT_FILE
    ? readFileSync(env.FIREBASE_SERVICE_ACCOUNT_FILE, 'utf8') : null);
  if (!json) throw new Error('Firebase is not configured');
  return accountSchema.parse(JSON.parse(json));
}

async function firebaseAccessToken() {
  if (cached && cached.until > Date.now() + 60000) return cached.token;
  const account = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token',
    iat: now, exp: now + 3600 })}`;
  const signer = createSign('RSA-SHA256');
  signer.update(input);
  const assertion = `${input}.${signer.sign(account.private_key).toString('base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Firebase authentication failed (${response.status})`);
  const result = z.object({ access_token: z.string(), expires_in: z.number() }).parse(await response.json());
  cached = { token: result.access_token, until: Date.now() + result.expires_in * 1000 };
  return cached.token;
}

export async function notifyCall(userId: string, kind: 'incoming' | 'cancelled' | 'draft_ready', callId: string, title: string) {
  if (!pushConfigured() || !pool) return;
  try {
    const account = serviceAccount();
    const devices = await pool.query<{ token: string }>('select token from public.call_push_tokens where user_id=$1', [userId]);
    if (!devices.rows.length) return;
    const accessToken = await firebaseAccessToken();
    await Promise.all(devices.rows.map(async ({ token }) => {
      const callSignal = kind === 'incoming' || kind === 'cancelled';
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token,
          ...(callSignal ? {} : { notification: { title, body: 'Tap to review the order draft.' } }),
          data: { kind, call_id: callId, caller_name: kind === 'incoming' ? title.replace(/^Call from /, '') : '' },
          android: { priority: 'HIGH', ...(callSignal ? {} : { notification: { channel_id: 'bolovyapar-drafts-v1' } }) } } }),
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) logger.warn({ status: response.status, kind }, 'FCM call notification failed');
    }));
  } catch (error) { logger.warn({ err: error, kind }, 'Could not send call notification'); }
}

export async function notifyBill(userId: string, deliveryId: string, orderId: string,
  documentKind: 'invoice' | 'confirmation', supplierName: string) {
  if (!pushConfigured() || !pool) return;
  try {
    const account = serviceAccount();
    const devices = await pool.query<{ token: string }>('select token from public.call_push_tokens where user_id=$1', [userId]);
    if (!devices.rows.length) return;
    const accessToken = await firebaseAccessToken();
    await Promise.all(devices.rows.map(async ({ token }) => {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.project_id)}/messages:send`, {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token,
          notification: { title: documentKind === 'invoice' ? 'New tax invoice' : 'New order confirmation',
            body: `From ${supplierName}. Tap to view the bill.` },
          data: { kind: 'bill_received', delivery_id: deliveryId, order_id: orderId },
          android: { priority: 'HIGH', notification: { channel_id: 'bolovyapar-bills-v1' } } } }),
        signal: AbortSignal.timeout(10000)
      });
      if (!response.ok) logger.warn({ status: response.status, kind: 'bill_received' }, 'FCM bill notification failed');
    }));
  } catch (error) { logger.warn({ err: error, kind: 'bill_received' }, 'Could not send bill notification'); }
}
