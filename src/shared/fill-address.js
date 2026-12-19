import { fingerprint } from './fingerprint.js';

// In FAO's Express form every answer can replace the URL. Identify the page
// and quote independently of the request that rendered it.
const FAO_ID = /^(?:id|(?:quote|policy|application|submission|customer|client|account|record)(?:id|key|number|no|guid)?)$/i;
const PROGRESSIVE = /(^|\.)(foragentsonly|progressive)\.com$/i;
const OTHER_CARRIERS = /(^|\.)(geico|amwinsadmittedplacement)\.com$/i;

function faoIdentity(params) {
  const identity = new URLSearchParams();
  params.forEach((value, key) => {
    if (key === 'pageName' || FAO_ID.test(key.replace(/[-_]/g, ''))) identity.append(key, value);
  });
  identity.sort();
  return identity.toString();
}

export function fillAddress(url) {
  const address = url?.replace(/([?&]pageName=[^&#]*)-Reload(?=&|#|$)/, '$1');
  let target;
  try { target = new URL(address); } catch { return address; }
  const progressive = PROGRESSIVE.test(target.hostname);
  if (!progressive && !OTHER_CARRIERS.test(target.hostname)) return address;
  if (progressive && /\/Express\/Default\.aspx$/i.test(target.pathname) && target.searchParams.get('pageName')) {
    target.search = faoIdentity(target.searchParams);
    if (!target.hash.startsWith('#/')) target.hash = faoIdentity(new URLSearchParams(target.hash.slice(1)));
  } else {
    // Keep unknown query keys, hash routes and identifiers. Only a named
    // section and render metadata can change without leaving the form.
    target.searchParams.delete('_dc');
    target.searchParams.delete('renderToken');
    target.searchParams.sort();
    if (/^#[a-z][a-z_-]*$/i.test(target.hash)) target.hash = '';
  }
  return target.href;
}

// Never send the top tab's raw query parameters into child frames.
export function fillAddressKey(url) {
  return url ? fingerprint(fillAddress(url)) : null;
}
