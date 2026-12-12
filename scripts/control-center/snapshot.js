export const token = document.querySelector('meta[name="cc-token"]')?.getAttribute('content') ?? '';
export const $ = (/** @type {string} */ sel) =>
  /** @type {HTMLElement} */ (document.querySelector(sel));

/** @type {any} */
export let snap = null;
export async function api(/** @type {string} */ path, /** @type {RequestInit} */ init = {}) {
  const res = await fetch(path, {
    ...init,
    headers: { 'x-cc-token': token, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

export async function refreshSnapshot() {
  snap = await api('/api/snapshot');
}
