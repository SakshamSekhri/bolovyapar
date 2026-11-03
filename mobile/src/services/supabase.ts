import 'react-native-url-polyfill/auto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as ExpoCrypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';

if (Platform.OS !== 'web') {
  // Supabase's PKCE flow uses Web Crypto. React Native exposes `crypto` without
  // these methods, so provide the native implementations before OAuth starts.
  const nativeCrypto = globalThis.crypto ?? {};
  if (!globalThis.crypto) {
    Object.defineProperty(globalThis, 'crypto', { value: nativeCrypto, configurable: true });
  }
  if (typeof nativeCrypto.getRandomValues !== 'function') {
    Object.assign(nativeCrypto, { getRandomValues: ExpoCrypto.getRandomValues });
  }
  if (typeof nativeCrypto.subtle?.digest !== 'function') {
    Object.assign(nativeCrypto, { subtle: {
      digest: (algorithm: string, data: BufferSource) => {
        if (algorithm !== 'SHA-256') throw new Error(`Unsupported PKCE digest: ${algorithm}`);
        return ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, data);
      }
    } });
  }
}

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const supabase: SupabaseClient | null = url && key
  ? createClient(url, key, {
      auth: {
        storage: Platform.OS === 'web' ? globalThis.localStorage : {
          getItem: (storageKey: string) => SecureStore.getItemAsync(storageKey),
          setItem: (storageKey: string, value: string) => SecureStore.setItemAsync(storageKey, value),
          removeItem: (storageKey: string) => SecureStore.deleteItemAsync(storageKey)
        },
        flowType: 'pkce',
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false
      }
    })
  : null;

export const isSupabaseConfigured = Boolean(supabase);

if (Platform.OS !== 'web' && supabase) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}
