import { attr, els, kids, decode, textOf, oneLine } from './html.mjs';
import { stemOf, hasAncestorClass, inSummary } from './fields.mjs';
import { findPii } from '../privacy.mjs';
// ---------------------------------------------------------------------------------------------------
// The fake identity. Shapes the committed-fixture scan (scripts/lib/privacy.mjs ALLOWED) accepts; the
// premiums repeat their digits so nobody mistakes them for a rate.
export const FAKE = {
  vins: ['1FTBR3X89MKA12346', '1FTBR3X86MKA12398', '54DC4W1B0KS800000'],
  email: 'client@example.test',
  phone: '(402) 555-0100',
  first: 'SAMPLE',
  last: 'DRIVER',
  owner: 'SAMPLE DRIVER',
  agent: 'SAMPLE AGENT',
  agency: 'SAMPLE AGENCY',
  business: 'SAMPLE TRUCKING LLC',
  street: '1 Test Way',
  zip: '68102',
  city: 'OMAHA',
  dob: '01/02/1968',
  vehicle: { year: '2019', make: 'RAM', model: '1500' },
};
// Text inputs that may keep a value in the fixture: GEICO's own prefills, faked (the gateway's ZIP on
// Business Class & USDOT). test/geico-fixture.test.mjs allows exactly these.
export const PREFILLS = { GiveInitialZipCode: FAKE.zip };
export function secretPattern(s, flags) {
  const literal = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const words = literal.replace(/\s+/g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}_])${words}(?![\\p{L}\\p{N}_])`, flags);
}
export const bump = (o, k, by = 1) => {
  o[k] = (o[k] ?? 0) + by;
};
// ---------------------------------------------------------------------------------------------------
// 1. The sensitive values the pages mark or show. They build the fake identity (one for all pages, so a
// first name typed on Add Driver maps to the same fake in the driver list) and the refusal list.
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const EMAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/;
const PHONE = /^\(?\d{3}\)?[-. ]?\d{3}[-. ]\d{4}$/;
export const VEHICLE_LINE = /^(19|20)\d{2} [A-Z0-9][A-Z0-9-]*(?: [A-Za-z0-9-]+)*$/;
export const PREMIUM = /\$\s?\d{1,3}(?:,\d{3})*\.\d{2}/g;
const INPUT_FAKE = {
  GiveFirstName: FAKE.first,
  GiveLastName: FAKE.last,
  GiveStreet: FAKE.street,
  GiveZip: FAKE.zip,
  GiveInitialZipCode: FAKE.zip,
  GiveBusinessName: FAKE.business,
  GiveEmail: FAKE.email,
  GivePhoneNumber: FAKE.phone,
  GiveBusinessPhoneNumber: FAKE.phone,
  GiveDateOfBirth: FAKE.dob,
};

export function learn(trees) {
  const state = { repl: new Map(), secrets: new Map(), vinN: 0, amounts: new Map() };
  const secret = (v, cat) => {
    v = oneLine(v);
    if (v.length >= 2 && !/^(yes|no|true|false|please select|other|none|ssp)$/i.test(v)) {
      if (!state.secrets.has(v)) state.secrets.set(v, cat);
    }
  };
  const map = (orig, fake, cat) => {
    const v = oneLine(orig);
    if (v.length < 2) return;
    secret(v, cat);
    if (!state.repl.has(v)) state.repl.set(v, fake);
  };
  const nextVin = () => FAKE.vins[state.vinN++ % FAKE.vins.length];
  const classify = (v, label, position) => {
    if (VIN.test(v)) return nextVin();
    if (EMAIL.test(v)) return FAKE.email;
    if (PHONE.test(v)) return FAKE.phone;
    if (/^\d{5}$/.test(v)) return FAKE.zip;
    if (/agency/i.test(label)) return FAKE.agency;
    if (/^name$/i.test(label)) return FAKE.agent;
    if (position === 1) return FAKE.last;
    if (position === 0) return FAKE.first;
    return FAKE.owner;
  };
  const elements = trees.flatMap(els);
  for (const n of elements) {
    // Typed or prefilled input values by stem; hidden inputs (ssotoken, tkey) are dropped, never faked.
    if (
      n.name === 'input' &&
      attr(n, 'value') &&
      !['radio', 'checkbox'].includes(attr(n, 'type'))
    ) {
      const v = decode(attr(n, 'value'));
      const stem = stemOf(attr(n, 'name') || attr(n, 'id'));
      if (attr(n, 'type') === 'hidden') secret(v, 'hidden input');
      else if (stem === 'GiveVinPreQuote' || VIN.test(v)) map(v, nextVin(), 'vin');
      else map(v, INPUT_FAKE[stem] ?? '', `input ${stem ?? '?'}`);
    }
    for (const k of ['href', 'action'])
      for (const m of decode(attr(n, k) ?? '').matchAll(/[?&#;]([\w.-]+)=([^&#;]+)/g)) {
        let v = m[2];
        try {
          v = decodeURIComponent(v);
        } catch {
          /* kept as saved */
        }
        secret(v, 'link token');
      }
  }
  for (const n of elements) {
    // Texts GEICO marks for Quantum Metric encryption: names, VINs.
    if (
      attr(n, 'data-qm-encrypt') === 'true' &&
      !['input', 'fieldset', 'select'].includes(n.name)
    ) {
      const v = oneLine(textOf(n));
      if (v && !state.repl.has(v)) {
        // Two marked names side by side (driver list: first, last) keep that order.
        const sibs = (n.parent?.children ?? []).filter(
          (c) => c.type === 'el' && attr(c, 'data-qm-encrypt') === 'true',
        );
        map(v, classify(v, '', sibs.length === 2 ? sibs.indexOf(n) : -1), 'marked text');
      }
    }
    // The summary panel (contact, agent, agency); the rating context (state, segment) is kept.
    if (n.name === 'li' && inSummary(n)) {
      const divs = kids(n).filter((c) => c.name === 'div');
      const label = divs[0] ? oneLine(textOf(divs[0])) : '';
      const v = divs[1] ? oneLine(textOf(divs[1])) : '';
      if (v && !/^(rated state|business segment)$/i.test(label))
        map(v, classify(v, label), 'summary');
    }
    // The summary header (the customer's name once GEICO knows it).
    if (/^(h3|p)$/.test(n.name) && hasAncestorClass(n, 'consolidated-summary-driver-info')) {
      const v = oneLine(textOf(n));
      if (v) map(v, FAKE.owner, 'summary header');
    }
    // The ZIP lookup's city.
    if (n.name === 'select' && stemOf(attr(n, 'id')) === 'GiveCity') {
      for (const o of kids(n).filter((c) => c.name === 'option')) {
        const t = oneLine(textOf(o));
        if (t && !/^(please select|other)$/i.test(t)) map(t, FAKE.city, 'city');
      }
    }
    // Vehicle headlines ("2020 MAKE MODEL" next to a VIN) and the select2 texts they come from. Replaced in
    // place (scrubPage), never through the global map: a year also appears in GEICO's own lists.
    if (n.name === 'strong' || n.name === 'p') {
      for (const c of n.children) {
        if (c.type !== 'text') continue;
        const vehicle = oneLine(decode(c.v));
        if (VEHICLE_LINE.test(vehicle)) secret(vehicle, 'vehicle');
      }
    }
    // Premiums: replaced by fakes wherever they occur outside option lists.
    if (n.name === 'option') continue;
    for (const c of n.children) {
      if (c.type !== 'text') continue;
      for (const m of decode(c.v).matchAll(PREMIUM)) secret(m[0].replace(/\s/g, ''), 'premium');
    }
  }
  return state;
}
// ---------------------------------------------------------------------------------------------------
// 5. Privacy gate: the fixture is refused on any finding.
export const TOKEN_PATTERNS = [
  /ssotoken/i,
  /\btkey\b/i,
  /geicoApp/i,
  /retentionKey/i,
  /conversationId/i,
  /\bauth=/i,
  /commercialPolicyRef/i,
  /convToken/i,
  /saved from url/i,
];
export function privacyFindings(html, secrets = new Map()) {
  const out = {};
  for (const h of findPii(html)) bump(out, `findPii ${h.kind}`);
  for (const re of TOKEN_PATTERNS) if (re.test(html)) bump(out, `token ${re.source}`);
  if (/href="[^"]*[?]/i.test(html)) bump(out, 'link with a query');
  for (const m of html.matchAll(/<script\b[^>]*>/gi))
    if (m[0] !== '<script src="mock.js">') bump(out, 'script other than mock.js');
  const fakes = new Set(
    [
      ...Object.values(FAKE)
        .flat()
        .filter((v) => typeof v === 'string'),
      ...Object.values(FAKE.vehicle),
    ].map((v) => v.toLowerCase()),
  );
  const text = decode(html);
  for (const [v, cat] of secrets) {
    if (v.length < 3 || fakes.has(v.toLowerCase())) continue;
    const re = secretPattern(v, 'iu');
    if (re.test(html) || re.test(text)) bump(out, `harvested ${cat}`);
  }
  return out;
}
