import { defaultApiUrl } from './api';
import { authenticatedFetch, NetworkUnavailableError } from './authenticatedFetch';

export type Call = {
  id: string; status: 'ringing' | 'active' | 'declined' | 'missed' | 'ended' | 'failed';
  initiator_kind: 'supplier' | 'retailer';
  supplier_name: string; retailer_name: string; created_at: string; answered_at: string | null; ended_at: string | null;
  supplier_consent_at: string | null; retailer_consent_at: string | null;
  supplier_call_consent_at: string | null; retailer_call_consent_at: string | null;
  supplier_captions_consent_at: string | null; retailer_captions_consent_at: string | null;
  captions_status: 'none' | 'starting' | 'active' | 'stopped' | 'failed';
  recording_status: 'none' | 'starting' | 'recording' | 'stopping' | 'processing' | 'ready' | 'failed';
  recording_error: string | null; transcript: string | null; extracted_order: unknown;
  audio_retained_until: string | null; review_order_id: string | null;
};
export type CallChoices = { call_consent: true; recording_consent: boolean; captions_consent: boolean };

async function request<T>(token: string, path: string, method = 'GET', body?: object, timeoutMs?: number): Promise<T> {
  if (!defaultApiUrl) throw new Error('Set EXPO_PUBLIC_API_URL to your backend address');
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  let response: Response;
  try {
    response = await authenticatedFetch(token, `${defaultApiUrl.replace(/\/$/, '')}/api/account/calls${path}`,
      { method, cache: 'no-store', headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined, signal: controller?.signal });
  } finally { if (timer) clearTimeout(timer); }
  if (response.status === 204) return undefined as T;
  const result = await response.json();
  if (!response.ok) throw new Error(result?.error?.message ?? `Call API returned ${response.status}`);
  return result as T;
}

export const callsApi = {
  status: (token: string) => request<{ configured: boolean; recording_configured: boolean; push_configured: boolean; captions_configured: boolean }>(token, '/status'),
  retailers: (token: string) => request<{ retailers: { id: string; name: string }[] }>(token, '/retailers'),
  suppliers: (token: string) => request<{ suppliers: { id: string; name: string }[] }>(token, '/suppliers'),
  list: (token: string) => request<{ calls: Call[] }>(token, ''),
  get: (token: string, id: string) => request<{ call: Call }>(token, `/${encodeURIComponent(id)}`),
  create: (token: string, retailer_business_id: string, choices: CallChoices) => request<{ call: Call }>(token, '', 'POST', { retailer_business_id, ...choices }),
  createSupplier: (token: string, supplier_business_id: string, choices: CallChoices) =>
    request<{ call: Call }>(token, '', 'POST', { supplier_business_id, ...choices }),
  respond: (token: string, id: string, accept: boolean, choices?: CallChoices) => request<{ call: Call; join?: { token: string; url: string } }>(token, `/${encodeURIComponent(id)}/respond`, 'POST', { accept, ...(accept ? choices : {}) }),
  joinToken: (token: string, id: string) => request<{ token: string; url: string }>(token, `/${encodeURIComponent(id)}/token`),
  consent: (token: string, id: string, consent: boolean) => request<{ call: Call }>(token, `/${encodeURIComponent(id)}/consent`, 'POST', { consent }),
  captionsConsent: (token: string, id: string, consent: boolean) => request<{ call: Call }>(token, `/${encodeURIComponent(id)}/captions-consent`, 'POST', { consent }),
  end: (token: string, id: string) => request<{ call: Call }>(token, `/${encodeURIComponent(id)}/end`, 'POST', undefined, 12000),
  process: (token: string, id: string) => request<{ call: Call }>(token, `/${encodeURIComponent(id)}/process`, 'POST'),
  audioUrl: (token: string, id: string) => request<{ url: string; expires_in_seconds: number }>(token, `/${encodeURIComponent(id)}/audio-url`),
  linkOrder: async (token: string, id: string, order_id: string) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      try { return await request<{ linked: boolean }>(token, `/${encodeURIComponent(id)}/link-order`, 'POST', { order_id }, 12000); }
      catch (error) {
        if (attempt || !(error instanceof NetworkUnavailableError || error instanceof Error && error.name === 'AbortError')) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    throw new Error('Could not link call audio');
  },
  releaseAudio: (token: string, id: string) => request<{ released: boolean }>(token, `/${encodeURIComponent(id)}/audio/release`, 'POST', undefined, 10000),
  pushToken: (token: string, deviceToken: string) =>
    request<void>(token, '/push-token', 'PUT', { token: deviceToken, platform: 'android' }),
  removePushToken: (token: string, deviceToken: string) =>
    request<void>(token, '/push-token', 'DELETE', { token: deviceToken })
};
