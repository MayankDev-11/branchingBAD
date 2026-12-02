const DEVICE_ID_STORAGE_KEY = 'rt_device_id';
const DEVICE_ID_PATTERN = /^[a-zA-Z0-9_-]{4,48}$/;

export const DEVICE_ID_HEADER = 'X-RootTrace-Device-Id';

let cachedDeviceId: string | null = null;

function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  const partA = Math.random().toString(36).slice(2, 8);
  const partB = Math.random().toString(36).slice(2, 8);
  return `${partA}${partB}`.replace(/[^a-zA-Z0-9_-]/g, '').padEnd(12, '0').slice(0, 12);
}

export function getClientDeviceId(): string {
  if (cachedDeviceId && DEVICE_ID_PATTERN.test(cachedDeviceId)) {
    return cachedDeviceId;
  }

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && DEVICE_ID_PATTERN.test(existing)) {
        cachedDeviceId = existing;
        return existing;
      }
      const generated = generateDeviceId();
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
      cachedDeviceId = generated;
      return generated;
    }
  } catch {
    // Restricted storage environment (e.g., private browsing quota or blocked storage)
  }

  cachedDeviceId = generateDeviceId();
  return cachedDeviceId;
}

/**
 * Merges the anonymous RootTrace device identifier header into any HeadersInit
 * without ever setting Content-Type (preserving FormData boundaries and raw File uploads).
 */
export function withDeviceHeader(headers?: HeadersInit): Headers {
  const merged = new Headers(headers);
  if (!merged.has(DEVICE_ID_HEADER)) {
    merged.set(DEVICE_ID_HEADER, getClientDeviceId());
  }
  return merged;
}
