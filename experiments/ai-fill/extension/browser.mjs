import { allowedTab, origin, validateBatch } from './policy.mjs';
import { readVisible } from './reader.mjs';

export async function captureTab(targetId = null, expectedOrigin = null, token = '') {
  const getTab = async () =>
    targetId == null
      ? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
      : chrome.tabs.get(targetId);
  const tab = await getTab();
  if (!tab?.id || !allowedTab(tab.url) || (expectedOrigin && new URL(tab.url).origin !== expectedOrigin))
    throw Error('Open a commercial quote, then click the Luna Preview extension icon on that tab.');
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    world: 'ISOLATED',
    func: readVisible,
    args: [targetId != null, token],
  });
  const after = await getTab();
  if (after?.id !== tab.id || after.url !== tab.url) throw Error('The page changed. Read it again.');
  const frames = results.filter((r) => r.result).sort((a, b) => a.frameId - b.frameId);
  if (!frames.some((r) => r.frameId === 0))
    throw Error('No visible quote controls. Wait for the page to finish loading and try again.');
  return {
    tabId: tab.id,
    documents: frames.map((r) => r.documentId),
    frames: frames.map((r) => r.result),
    partial: frames.reduce((count, r) => count + r.result.frames, 0) > frames.length - 1,
  };
}

async function post(path, batch, signal) {
  const response = await fetch(origin + '/api/preview/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    signal,
    body: JSON.stringify(batch),
  });
  if (!response.ok) throw Error('Request declined');
  return response.json();
}

export const pilotRequest = (body) => post('pilot', body, AbortSignal.timeout(26000));
export const getLibrary = () => post('library', {}, AbortSignal.timeout(1800));
export async function saveTest(test) {
  const saved = await post('test', test, AbortSignal.timeout(8000));
  if (saved.id !== test.id || saved.revision !== test.revision) throw Error('Save not confirmed');
}

export async function sendApproved(batch, signal) {
  if (!validateBatch(batch)) throw Error('This selection cannot be sent.');
  const { concepts } = await post('luna', batch, signal);
  if (!Array.isArray(concepts) || concepts.length !== batch.fields.length) throw Error('Invalid result');
  return concepts;
}
