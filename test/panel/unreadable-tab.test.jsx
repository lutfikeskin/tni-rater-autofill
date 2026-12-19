import { beforeEach, expect, test, vi } from 'vitest';

// Scout review 2026-12-11: Chrome hides the address of every site the extension has no access to,
// so the agent's email or agency system read as "No access to this page" and the panel told them to
// allow it and reload. A tab with no address is unreadable only while a rater site's access is withheld.
const chromeStub = vi.hoisted(() => {
  const noop = { addListener() {}, removeListener() {} };
  const area = () => {
    const data = {};
    return { get: async (k) => (k == null ? { ...data } : Object.fromEntries([].concat(k).map((x) => [x, data[x]]))), set: async (o) => { Object.assign(data, o); }, remove: async () => {} };
  };
  const stub = {
    granted: true,
    asked: [],
    scripting: { executeScript: async () => [] },
    storage: { local: area(), session: area(), onChanged: noop },
    runtime: {
      id: 'test',
      getManifest: () => ({ version: '0.0.0', host_permissions: ['https://*.geico.com/*', 'https://api.openai.com/*', 'http://localhost/*'] }),
      sendMessage: async () => {}, onMessage: noop, getURL: (p) => p,
    },
    permissions: { contains: async ({ origins }) => { stub.asked.push(origins); return stub.granted; }, onAdded: noop, onRemoved: noop },
    tabs: { query: async () => [{ id: 4, windowId: 1, status: 'complete', active: true }], get: async () => null, onActivated: noop, onUpdated: noop, onRemoved: noop },
    webNavigation: { getAllFrames: async () => [] },
  };
  globalThis.chrome = /** @type {any} */ (stub);
  return stub;
});

const { state } = await import('../../sidepanel/panel/core.js');
const { refreshTab } = await import('../../sidepanel/panel/tab.js');
const { raterOrigins } = await import('../../src/carriers.js');
const manifest = (await import('../../manifest.json')).default;

test('the rater sites asked about are the manifest\'s carrier hosts, not the AI, usage or local ones', () => {
  expect(raterOrigins(manifest.host_permissions)).toEqual(['https://*.foragentsonly.com/*', 'https://*.progressive.com/*', 'https://*.geico.com/*', 'https://*.amwinsadmittedplacement.com/*']);
});

beforeEach(() => {
  document.body.innerHTML = ['brand', 'carrier-line', 'site', 'site-caption', 'site-count', 'site-step', 'site-track'].map((id) => `<div id="${id}"></div>`).join('') + '<img id="site-logo"><button id="pop-out"></button><button id="dock-back"></button><div id="report"></div><div id="past"></div>';
  chromeStub.asked = [];
});

test('a site with no address, every rater site allowed, is not a rater page', async () => {
  chromeStub.granted = true;
  await refreshTab();
  expect(chromeStub.asked).toEqual([['https://*.geico.com/*']]);
  expect(state.tab).toMatchObject({ id: 4, unreadable: false });
  expect(document.getElementById('site').textContent).toBe('Not a rater page');
});

test('with a rater site\'s access withheld, a tab with no address is a page the extension can\'t read', async () => {
  chromeStub.granted = false;
  await refreshTab();
  expect(state.tab).toMatchObject({ id: 4, unreadable: true });
  expect(document.getElementById('site').textContent).toBe('No access to this page');
});
