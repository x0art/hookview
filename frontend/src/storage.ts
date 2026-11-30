// storage.ts — sessionStorage access for the API key, isolated so the hook
// layer stays DOM-free and testable.
//
// Static L3595-3599: the key is persisted to sessionStorage under
// 'hookview_api_key' — read once at boot, written on every user-initiated
// connect. sessionStorage (not localStorage) so a closed tab drops the key.

const API_KEY_STORAGE_KEY = 'hookview_api_key';

/** Read the persisted API key; '' when absent or when storage is unavailable. */
export function loadStoredApiKey(): string {
  try {
    return sessionStorage.getItem(API_KEY_STORAGE_KEY) ?? '';
  } catch {
    // Storage may be blocked (private mode, no-JS sandbox) — boot with no key.
    return '';
  }
}

/** Persist the API key; no-op when storage is unavailable. */
export function storeApiKey(key: string): void {
  try {
    sessionStorage.setItem(API_KEY_STORAGE_KEY, key);
  } catch {
    /* best effort */
  }
}
