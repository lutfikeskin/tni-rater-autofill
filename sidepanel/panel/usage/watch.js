// Identify the active quote page and manage its recorder.
/** @import { PageMessage } from '../../../types.js' */
import { inExtension } from '../env.js';
import { logCrash } from '../core/recovery.js';
import { state } from '../core/state.js';
import { framesReady, noteFrameTimeout } from '../core/frames.js';

// Progressive re-renders a page as "<Page>-Reload"; it's the same page.
const samePage = (p) => (p ?? '').replace(/-Reload$/, '');
// Progressive names its pages in ?pageName=; other sites by path or #/route (ids normalised).
const pageOf = (url) => {
  try {
    const u = new URL(url);
    const route = (u.pathname + (u.hash.startsWith('#/') ? u.hash.slice(1).split('?')[0] : '')).replace(/\/(?:[0-9a-f]{8}-[0-9a-f-]{27,}|\d{3,})(?=\/|$)/gi, '/:id');
    return samePage(u.searchParams.get('pageName') || route);
  } catch { return null; }
};

// Watch the rater tab while an intake is loaded. Only carrier pages; never other sites. Practice
// pages get it too (follow-up fills need it) but nothing from them goes in the usage log.
// A recorder already in the page is reused, and may still be paused by a fill the panel never
// finished (closed mid-fill): it is told to resume, unless a fill or AI apply is under way here.
async function ensureRecorder() {
  if (!inExtension || !state.intake || !state.tab?.carrier) return;
  const tabId = state.tab.id;
  // The developer recording's trace goes in with the recorder, whose readers it uses, into the tab
  // being recorded only (again after each page load).
  const trace = state.recording?.tabId === tabId && !state.recording.stopping ? ['src/content/trace.js'] : [];
  // The carrier's page adapter goes into the recorder's world too, first: how its fields are keyed
  // (field-key.js) and its pages drawn (the recorder) are its own. The kit's world gets its own copy
  // (injectKit): on Progressive that is the page's world, which this one can't see.
  const adapter = state.tab.carrier.pageAdapter ? [state.tab.carrier.pageAdapter] : [];
  const files = [...adapter, 'src/content/field-key.js', 'src/content/recorder.js', ...trace];
  const inject = (target) => {
    // A new GEICO frame can start loading after framesReady. Install the document
    // listeners now so its document_idle doesn't hold up every other frame.
    const p = chrome.scripting.executeScript({ target, files, injectImmediately: true });
    if (typeof setTimeout !== 'function') return p;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('recorder timeout')), 2500);
      Promise.resolve(p).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    });
  };
  // Every frame, less those whose document hasn't loaded and isn't waited for (framesReady).
  let ready = await framesReady(tabId);
  try {
    await inject(ready ? { tabId, frameIds: ready } : { tabId, allFrames: true });
  } catch (e) {
    // A frame named here went meanwhile, and Chrome refuses the whole call then (runKit): the frames
    // as they are now, once.
    if (ready && /No frame with id/i.test(String(e?.message))) {
      ready = await framesReady(tabId);
      try { await inject(ready ? { tabId, frameIds: ready } : { tabId, allFrames: true }); } catch { return; }
    } else if (e?.message === 'recorder timeout') {
      // Said in the usage log with the tab's next fill (noteFrameTimeout).
      noteFrameTimeout(tabId, 'recorder injection');
      try { await inject({ tabId, frameIds: [0] }); } catch { return; }
    } else {
      return; /* page not ready or not allowed; tried again on the next tab update */
    }
  }
  if (!state.filling) await tellRecorder('resume', tabId);
}

/** @param {'pause' | 'resume'} cmd @param {number} [tabId] */
async function tellRecorder(cmd, tabId = state.tab?.id) {
  if (!Number.isInteger(tabId)) return;
  let timer;
  try {
    const message = chrome.tabs.sendMessage(tabId, /** @type {PageMessage} */ ({ ra: 'recorder', cmd }));
    // A newly opened page may have no recorder to pause yet.
    const sent = cmd === 'pause' ? message.catch(() => {}) : message;
    if (typeof setTimeout !== 'function') { await sent; return; }
    await Promise.race([sent, new Promise(resolve => {
      timer = setTimeout(() => { noteFrameTimeout(tabId, `recorder ${cmd}`); resolve(undefined); }, 3000);
    })]);
  } catch (error) {
    if (cmd === 'pause') throw error;
    logCrash(error, 'recorder');
  } finally {
    if (timer != null) clearTimeout(timer);
  }
}

export { ensureRecorder, pageOf, samePage, tellRecorder };
