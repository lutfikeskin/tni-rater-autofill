import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  collectEnteredAnswers,
  guardianCardFromResult,
  needsYearsExtractionFallback,
  parseBusinessYearsFromLine,
  runQuoteAudit,
  triageDriverNames,
  triageNotes,
} from '../../sidepanel/panel/guardian.js';
import { GuardianCard, guardianHolder } from '../../sidepanel/panel/ai-view.jsx';
import { DECISIONS_MODEL, reviewNotesWithDecisions } from '../../src/ai/decisions.js';

afterEach(cleanup);

describe('collectEnteredAnswers', () => {
  test("collects filled and kept answers and the agent's page changes, deduplicates by key, and ignores gone/otherStep/blank items", () => {
    const frames = [
      {
        filled: [
          { key: 'k-al', label: 'Auto Liability Limit', now: '$1,000,000 CSL', path: 'coverage.autoLiability', controlKind: 'select' },
          { key: 'k-gone', label: 'Old Field', now: 'Yes', gone: true },
          { key: 'k-other', label: 'Other Step Field', now: 'Yes', otherStep: true },
          { key: 'k-blank', label: 'Blank Field', now: '   ' },
        ],
        kept: [
          { key: 'k-cargo', label: 'Cargo Limit', shown: '$100,000', path: 'coverage.cargoLimit' },
        ],
      },
    ];
    const snapshots = [
      {
        result: JSON.stringify([
          { page: 'Coverages' },
          [
            { key: 'k-al', label: 'Auto Liability Limit', section: 'Liability', kind: 'select', current: '$1,000,000 CSL' },
            { key: 'k-cargo', label: 'Cargo Limit', section: 'Cargo', kind: 'text', current: '$100,000' },
            { key: 'k-haz', label: 'Hazmat Placards', section: 'Operations', kind: 'radio', current: 'No' },
            { key: 'k-empty', label: 'Empty Question', kind: 'text', current: '' },
          ],
        ]),
      },
    ];

    const out = collectEnteredAnswers(frames, snapshots, { agentChanged: (key) => key === 'k-haz' });
    expect(out.map((x) => [x.key, x.label, x.value, x.controlKind, x.source])).toEqual([
      ['k-al', 'Auto Liability Limit', '$1,000,000 CSL', 'select', 'filled'],
      ['k-cargo', 'Cargo Limit', '$100,000', 'text', 'kept'],
      ['k-haz', 'Hazmat Placards', 'No', 'radio', 'agent'],
    ]);
  });

  test("leaves out what the page already held and nobody changed (its proposed dates, a default checkbox)", () => {
    const frames = [{ filled: [{ key: 'k-np', label: 'Is this a Non-Profit?', now: 'No', controlKind: 'radio' }] }];
    const snapshots = [{
      result: JSON.stringify(['https://example.test/quote', [
        { key: 'k-np', label: 'Is this a Non-Profit?', kind: 'radio', current: 'No' },
        { key: 'k-eff', label: 'Proposed Effective Date', kind: 'text', current: '12/11/2026' },
        { key: 'k-exp', label: 'Proposed Expiration Date', kind: 'text', current: '12/11/2027' },
        { key: 'k-none', label: 'NONE', kind: 'checkbox', current: 'unchecked' },
      ]]),
    }];
    expect(collectEnteredAnswers(frames, snapshots).map((x) => x.key)).toEqual(['k-np']);
  });
});

describe('Semantic Guardian advisory cards & audit runner', () => {
  test('clean audit stays completely silent', async () => {
    const onCard = vi.fn();
    const onLog = vi.fn();
    const auditQuote = vi.fn(async () => ({
      findings: [],
      riskScore: 0,
      riskConfidence: 0.94,
      clean: true,
      checked: 5,
      tokensIn: 820,
      tokensOut: 0,
      modelCalls: 1,
      ms: 190,
    }));

    const out = await runQuoteAudit({
      record: { coverage: { autoLiability: '1000000' } },
      frames: [{ filled: [{ key: 'k1', label: 'Auto Liability', now: '$1,000,000' }] }],
      context: { carrier: 'progressive', page: 'Coverages', active: {} },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      onCard,
      onLog,
    });

    expect(auditQuote).toHaveBeenCalledTimes(1);
    expect(onCard).not.toHaveBeenCalled();
    expect(out?.card).toBeNull();
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ai_audit',
      carrier: 'progressive',
      page: 'Coverages',
      checked: 5,
      flagged: 0,
      riskScore: 0,
      codes: [],
    }));

    const { container } = render(<GuardianCard card={null} />);
    expect(container.childElementCount).toBe(0);
  });

  test('stays silent and makes zero API calls when Decisions is not configured or AI is off', async () => {
    const auditQuote = vi.fn();
    const onCard = vi.fn();

    const r1 = await runQuoteAudit({
      record: { coverage: {} },
      frames: [{ filled: [{ key: 'k1', label: 'Auto Liability', now: '$1,000,000' }] }],
      context: { carrier: 'geico', page: 'Coverages' },
      cfg: { on: true, decisionsReady: false },
      auditQuote,
      onCard,
    });
    const r2 = await runQuoteAudit({
      record: { coverage: {} },
      frames: [{ filled: [{ key: 'k1', label: 'Auto Liability', now: '$1,000,000' }] }],
      context: { carrier: 'geico', page: 'Coverages' },
      cfg: { on: false, decisionsReady: true },
      auditQuote,
      onCard,
    });

    expect(r1).toBeNull();
    expect(r2).toBeNull();
    expect(auditQuote).not.toHaveBeenCalled();
    expect(onCard).not.toHaveBeenCalled();
  });

  test('mismatch findings render actionable, read-only advisory cards with Dismiss and never mention Luna', async () => {
    const onLog = vi.fn();
    const auditQuote = vi.fn(async () => ({
      findings: [
        {
          code: 'cov_cargo',
          category: 'coverage',
          severity: 'high',
          label: 'Cargo coverage',
          probability: 0.91,
          confidence: 0.88,
          msg: 'Intake requests $100,000 cargo coverage, but the quote shows No Cargo.',
        },
        {
          code: 'contradiction_hazmat',
          category: 'contradiction',
          severity: 'medium',
          label: 'Hazmat',
          probability: 0.84,
          confidence: 0.8,
          msg: 'Hazmat is marked No, while notes mention hauling fuel.',
        },
      ],
      riskScore: 3,
      riskConfidence: 0.86,
      clean: false,
      checked: 12,
      tokensIn: 1100,
      tokensOut: 0,
      modelCalls: 1,
      ms: 210,
    }));

    const holder = guardianHolder();
    document.body.append(holder.node);

    await runQuoteAudit({
      record: { coverage: { cargo: true, cargoLimit: 100000 } },
      frames: [{ filled: [{ key: 'k-cargo', label: 'Cargo', now: 'No' }] }],
      context: { carrier: 'progressive', page: 'Coverages', active: {} },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      onDismiss: () => holder.remove(),
      onCard: (card) => holder.say(card),
      onLog,
    });

    expect(holder.isConnected).toBe(true);
    const cardEl = holder.node.querySelector('.issue.warn');
    expect(cardEl).not.toBeNull();
    expect(cardEl?.getAttribute('role')).toBeNull();
    expect(holder.node.querySelector('.issue-title')?.textContent).toBe('2 potential mismatches to check');
    expect(holder.node.textContent).toContain('Coverage checks');
    expect(holder.node.textContent).toContain('Underwriting checks');
    expect(holder.node.textContent).toContain('Advisory check only — does not block continuing.');
    expect(holder.node.textContent).not.toContain('before continuing');
    expect(holder.node.textContent).not.toMatch(/\bLuna\b/);

    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ai_audit',
      flagged: 2,
      riskScore: 3,
      codes: ['cov_cargo', 'contradiction_hazmat'],
    }));

    const dismiss = holder.node.querySelector('button');
    expect(dismiss?.textContent).toBe('Dismiss');
    fireEvent.click(/** @type {HTMLButtonElement} */ (dismiss));
    expect(holder.isConnected).toBe(false);
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ai_audit_dismissed',
      carrier: 'progressive',
      page: 'Coverages',
      codes: ['cov_cargo', 'contradiction_hazmat'],
      riskScore: 3,
    }));
  });

  test('non-501 runtime errors surface a quiet non-blocking advisory note without claiming clean and redact client terms', async () => {
    const onCard = vi.fn();
    const onLog = vi.fn();
    const auditQuote = vi.fn(async () => {
      throw new Error('Decisions API 503 for Acme Hauling LLC');
    });

    const out = await runQuoteAudit({
      record: { applicant: { name: 'Acme Hauling LLC' }, coverage: { autoLiability: '1000000' } },
      frames: [{ filled: [{ key: 'k1', label: 'Auto Liability', now: '$1,000,000' }] }],
      context: { carrier: 'amwins', page: 'Coverages' },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      onCard,
      onLog,
    });

    expect(out?.clean).toBe(false);
    expect(out?.unavailable).toBe(true);
    expect(out?.card?.tone).toBe('info');
    expect(out?.card?.role).toBeUndefined();
    expect(out?.card?.title).toBe('Quote check unavailable (advisory only)');
    expect(out?.error).toContain('503');
    expect(out?.error).not.toContain('Acme Hauling LLC');
    expect(onCard).toHaveBeenCalledTimes(1);
    expect(onCard).toHaveBeenCalledWith(expect.objectContaining({
      tone: 'info',
      title: 'Quote check unavailable (advisory only)',
    }));
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ai_audit',
      flagged: 0,
      error: expect.not.stringContaining('Acme Hauling LLC'),
    }));
  });

  test('501 and 404 unconfigured-server errors stay completely silent', async () => {
    for (const status of [501, 404]) {
      const onCard = vi.fn();
      const onLog = vi.fn();
      const auditQuote = vi.fn(async () => {
        const err = new Error(`Decisions proxy not configured (${status})`);
        /** @type {any} */ (err).status = status;
        throw err;
      });

      const out = await runQuoteAudit({
        record: { coverage: { autoLiability: '1000000' } },
        frames: [{ filled: [{ key: 'k1', label: 'Auto Liability', now: '$1,000,000' }] }],
        context: { carrier: 'amwins', page: 'Coverages' },
        cfg: { on: true, decisionsReady: true },
        auditQuote,
        onCard,
        onLog,
      });

      expect(out?.clean).toBe(false);
      expect(out?.unavailable).toBe(true);
      expect(out?.card).toBeNull();
      expect(onCard).not.toHaveBeenCalled();
      expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
        type: 'ai_audit',
        flagged: 0,
        error: expect.stringContaining(String(status)),
      }));
    }
  });

  test('runtime audit error preserves error.usage token and call counters in ai_audit log', async () => {
    const onCard = vi.fn();
    const onLog = vi.fn();
    const auditQuote = vi.fn(async () => {
      const err = new Error('Malformed audit response after API call');
      /** @type {any} */ (err).usage = { tokensIn: 640, tokensOut: 18, modelCalls: 1 };
      throw err;
    });

    await runQuoteAudit({
      record: { coverage: { autoLiability: '1000000' } },
      frames: [{ filled: [{ key: 'k1', label: 'Auto Liability', now: '$1,000,000' }] }],
      context: { carrier: 'progressive', page: 'Coverages' },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      onCard,
      onLog,
    });

    expect(onCard).toHaveBeenCalledTimes(1);
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ai_audit',
      tokensIn: 640,
      tokensOut: 18,
      modelCalls: 1,
    }));
  });

  test('stale audits are discarded silently without rendering a card', async () => {
    const onCard = vi.fn();
    const onLog = vi.fn();
    let stale = false;
    const auditQuote = vi.fn(async () => {
      stale = true;
      return {
        findings: [{ code: 'cov_ntl', category: 'coverage', severity: 'high', label: 'NTL', msg: 'NTL mismatch' }],
        riskScore: 3,
        riskConfidence: 0.9,
        clean: false,
        checked: 4,
        tokensIn: 500,
        tokensOut: 0,
        modelCalls: 1,
        ms: 180,
      };
    });

    const out = await runQuoteAudit({
      record: { coverage: { ntl: true } },
      frames: [{ filled: [{ key: 'k1', label: 'NTL', now: 'No' }] }],
      context: { carrier: 'progressive', page: 'Coverages' },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      isStale: () => stale,
      onCard,
      onLog,
    });

    expect(out).toBeNull();
    expect(onCard).not.toHaveBeenCalled();
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ai_audit',
      error: 'Audit discarded: the page or intake changed.',
    }));
  });

  test('skips non-auditable pages and deduplicates identical audits via cache without extra API calls', async () => {
    const onCard = vi.fn();
    const onLog = vi.fn();
    const auditQuote = vi.fn(async () => ({
      findings: [{ code: 'guardian.cov.cargo', category: 'coverage', severity: 'high', label: 'Cargo', msg: 'Cargo mismatch' }],
      riskScore: 2,
      riskConfidence: 0.9,
      clean: false,
      checked: 8,
      tokensIn: 900,
      tokensOut: 0,
      cachedTokens: 600,
      modelCalls: 1,
      ms: 150,
    }));

    // Non-auditable pages never invoke auditQuote
    for (const page of ['/', 'PrintEmailFax', 'ChangePaymentPlan']) {
      const skipped = await runQuoteAudit({
        record: { coverage: { cargo: true } },
        frames: [{ filled: [{ key: 'k1', label: 'Cargo', now: 'No' }] }],
        context: { carrier: 'progressive', page },
        cfg: { on: true, decisionsReady: true },
        auditQuote,
        onCard,
        onLog,
      });
      expect(skipped).toBeNull();
    }
    expect(auditQuote).not.toHaveBeenCalled();

    // First run on Coverages calls auditQuote and logs cachedTokens; second identical run hits cache
    const cache = new Map();
    const inFlight = new Map();
    const frames = [{ filled: [{ key: 'k1', label: 'Cargo', now: 'No' }] }];
    const first = await runQuoteAudit({
      record: { coverage: { cargo: true } },
      frames,
      context: { carrier: 'progressive', page: 'CoveragesRates' },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      onCard,
      onLog,
      contextKey: 'ctx-1',
      cache,
      inFlight,
    });
    expect(auditQuote).toHaveBeenCalledTimes(1);
    expect(first?.card).not.toBeNull();
    expect(onLog).toHaveBeenCalledWith(expect.objectContaining({
      type: 'ai_audit',
      tokensIn: 900,
      cachedTokens: 600,
    }));

    const second = await runQuoteAudit({
      record: { coverage: { cargo: true } },
      frames,
      context: { carrier: 'progressive', page: 'CoveragesRates' },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      onCard,
      onLog,
      contextKey: 'ctx-1',
      cache,
      inFlight,
    });
    expect(auditQuote).toHaveBeenCalledTimes(1);
    expect(second?.cached).toBe(true);
    expect(second?.card).not.toBeNull();

    // Changing an entered answer invalidates the cache key and triggers a fresh audit
    await runQuoteAudit({
      record: { coverage: { cargo: true } },
      frames: [{ filled: [{ key: 'k1', label: 'Cargo', now: '$100,000' }] }],
      context: { carrier: 'progressive', page: 'CoveragesRates' },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      onCard,
      onLog,
      contextKey: 'ctx-1',
      cache,
      inFlight,
    });
    expect(auditQuote).toHaveBeenCalledTimes(2);
  });

  test('guardianCardFromResult returns null for empty/clean results', () => {
    expect(guardianCardFromResult(null)).toBeNull();
    expect(guardianCardFromResult({ clean: true, findings: [], riskScore: 0, riskConfidence: 0.9, checked: 3 })).toBeNull();
  });

  test('a shown but undismissed finding comes back on later pages; a dismissed one stays suppressed', async () => {
    const dismissedCodes = new Set();
    const finding = {
      code: 'guardian.contradiction.driver-exclusion',
      category: 'contradiction',
      severity: 'high',
      label: 'Driver exclusion / owner driving',
      probability: 0.88,
      confidence: 0.85,
      msg: 'Driver exclusion or owner-driving answers may contradict the intake or notes. Review driver setup.',
    };
    const auditQuote = vi.fn(async () => ({
      findings: [finding],
      riskScore: 2,
      riskConfidence: 0.85,
      clean: false,
      checked: 3,
      tokensIn: 500,
      tokensOut: 10,
      modelCalls: 1,
      ms: 120,
    }));

    const cards1 = [];
    let dismissAction = null;
    await runQuoteAudit({
      record: { drivers: [{ first: 'Sam', last: 'Lee' }] },
      frames: [{ filled: [{ key: 'k-drv', label: 'Owner drives', now: 'No' }] }],
      context: { carrier: 'progressive', page: 'Drivers', active: {} },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      dismissedCodes,
      onDismiss: () => {},
      onCard: (card) => {
        cards1.push(card);
        dismissAction = card?.actions?.[0]?.onClick ?? null;
      },
    });
    expect(cards1).toHaveLength(1);

    // The agent didn't dismiss it: a later page (here the final summary) shows it again.
    const cards2 = [];
    await runQuoteAudit({
      record: { drivers: [{ first: 'Sam', last: 'Lee' }] },
      frames: [{ filled: [{ key: 'k-veh', label: 'Vehicle Ownership', now: 'Owned' }] }],
      context: { carrier: 'progressive', page: 'Summary', active: {} },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      dismissedCodes,
      onDismiss: () => {},
      onCard: (card) => cards2.push(card),
    });
    expect(cards2).toHaveLength(1);

    // Clicking Dismiss suppresses it even on a re-fill of the original page.
    expect(typeof dismissAction).toBe('function');
    dismissAction();
    const cards3 = [];
    await runQuoteAudit({
      record: { drivers: [{ first: 'Sam', last: 'Lee' }] },
      frames: [{ filled: [{ key: 'k-drv', label: 'Owner drives', now: 'No' }] }],
      context: { carrier: 'progressive', page: 'Drivers', active: {} },
      cfg: { on: true, decisionsReady: true },
      auditQuote,
      dismissedCodes,
      onDismiss: () => {},
      onCard: (card) => cards3.push(card),
    });
    expect(cards3).toHaveLength(0);
  });
});

describe('Decisions-first intake triage & fallback', () => {
  function reviewYears(text, reviewNotes, yearsInBusiness = 6) {
    return triageNotes(
      { applicant: { yearsInBusiness }, claims: { text } },
      { decisionsReady: true, ready: !!reviewNotes },
      {
        today: new Date('2026-06-01'),
        reviewNotes,
        reviewNotesWithDecisions: (record, cfg, opts) => reviewNotesWithDecisions(record, cfg, {
          ...opts,
          call: async ({ body }) => ({
            model: DECISIONS_MODEL,
            answers: body.questions.map(({ type, name }) => ({
              type, name, probability: name.endsWith('__yearsStated') ? 0.99 : 0.01,
            })),
          }),
        }),
      },
    );
  }

  test('an office opening date cannot mask a different explicit business age', async () => {
    const reviewNotes = vi.fn();
    const result = await reviewYears('New office opened in 2020, 10 years in business', reviewNotes);
    expect(result.warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
    expect(reviewNotes).not.toHaveBeenCalled();
  });

  test('driver experience on a mixed line does not suppress the business age check or skip extraction', async () => {
    const text = 'Company began operations in 2024, driver has 6 years of experience';
    const reviewNotes = vi.fn(async () => ({ warnings: [{ code: 'ai.years-in-business' }] }));
    expect((await reviewYears(text, reviewNotes)).engine).toBe('fallback');
    expect(reviewNotes).toHaveBeenCalledTimes(1);
    expect((await reviewYears(text)).warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
  });

  test.each([
    'Established in 2024, driver has 6 years operating trucks',
    'Established in 2024, driver has been operating since 2020',
    'Driver has been operating for 6 years, established in 2024',
    'Company was established in 2024, driver has 6 years in business',
    'Driver has 6 years in business, the business was founded in 2024',
    'Company was established in 2024 and the driver has 6 years in business',
    'Company was established in 2024,driver has 6 years in business',
    'Since 2024, driver has 6 years in business',
  ])('uses the business start date despite driver operating history: %s', async (text) => {
    const reviewNotes = vi.fn();
    const result = await reviewYears(text, reviewNotes);
    expect(result.warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
    expect(parseBusinessYearsFromLine(text, 2026)).toEqual({ businessYears: null, businessSince: 2024 });
    expect(reviewNotes).not.toHaveBeenCalled();
  });

  test.each([
    '6 years in business, driver has 3-5 years of experience',
    'Driver has 3 to 5 years of experience, established in 2020',
    'Company has been operating since 2020, driver has 3-5 years operating trucks',
  ])('an unrelated range does not obscure a matching business age: %s', async (text) => {
    const reviewNotes = vi.fn();
    const result = await reviewYears(text, reviewNotes);
    expect(result.warnings).toEqual([]);
    expect(reviewNotes).not.toHaveBeenCalled();
  });

  test.each([
    'Company began operations last spring, driver has 6 years operating trucks',
    'Company began operations last spring, driver has been operating since 2020',
    'Company began operations last spring, driver got a license and started in 2020',
    'Company began operations last spring, driver has 3–5 years of experience',
  ])('unrelated driver history leaves an unclear business age for extraction: %s', async (text) => {
    const reviewNotes = vi.fn(async () => ({ warnings: [] }));
    expect((await reviewYears(text, reviewNotes)).engine).toBe('fallback');
    expect(reviewNotes).toHaveBeenCalledTimes(1);
    expect((await reviewYears(text)).warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
  });

  test.each([
    '3-6 years in business, driver has 6 years operating trucks',
    'Driver has 7 years of experience, in biz for 3 to 6 yrs',
    'Between 3 and 6 years in biz, driver has 3-5 years of experience',
    '3 or 6 years in business',
    'In business for three or six years',
  ])('a business range stays with the agent even when its upper limit matches: %s', async (text) => {
    const reviewNotes = vi.fn();
    const result = await reviewYears(text, reviewNotes);
    expect(result.warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
    expect(reviewNotes).not.toHaveBeenCalled();
  });

  test.each([
    'Company was established in 2024, 6 years in business',
    'Since 2024, 6 years in business',
    'Company was established in 2020 but founded in 2024',
  ])('conflicting business dates and counts stay open for the agent: %s', async (text) => {
    const reviewNotes = vi.fn(async () => ({ warnings: [] }));
    expect(parseBusinessYearsFromLine(text, 2026)).toBeNull();
    expect((await reviewYears(text, reviewNotes)).warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
    expect(reviewNotes).not.toHaveBeenCalled();
  });

  test.each([
    'Between 3 and 6 years in biz\nCompany began operations last spring',
    'Company began operations last spring\nCompany was established in 2024, 6 years in business',
  ])('an unclear line cannot clear a range or conflict on another line: %s', async (text) => {
    const reviewNotes = vi.fn(async () => ({ warnings: [] }));
    const result = await reviewYears(text, reviewNotes);
    expect(result.warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
    expect(reviewNotes).not.toHaveBeenCalled();
  });

  test.each([
    '1.5 years in biz, driver has 10 years of experience',
    'In business for 1.5 years',
    'One and a half years in business',
    '18-20 months in business',
  ])('compares the whole years that TNI reads from %s', async (text) => {
    const reviewNotes = vi.fn();
    expect(parseBusinessYearsFromLine(text, 2026)).toEqual({ businessYears: 1, businessSince: null });
    expect((await reviewYears(text, reviewNotes, 5)).warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
    expect((await reviewYears(text, reviewNotes, 1)).warnings).toEqual([]);
    expect(reviewNotes).not.toHaveBeenCalled();
  });

  test('a matching count on an earlier line does not clear a later business age discrepancy', async () => {
    const result = await reviewYears('6 yrs\n10 years in business');
    expect(result.warnings.map((w) => w.code)).toEqual(['ai.years-in-business']);
  });

  test('only unambiguous business dates or counts suppress a matching warning', async () => {
    for (const text of ['6 yrs', 'Opened in 2020', 'Company opened in 2020, driver has 10 years of experience',
      'Company was established in 2020, 6 years in business']) {
      const reviewNotes = vi.fn();
      const result = await reviewYears(text, reviewNotes);
      expect(result.warnings).toEqual([]);
      expect(reviewNotes).not.toHaveBeenCalled();
    }
    for (const text of ['New office opened in 2020', 'Business opened in 2024, 6 years in business']) {
      expect(parseBusinessYearsFromLine(text, 2026)).toBeNull();
    }
  });

  test('parseBusinessYearsFromLine parses explicit years/start year, handles plain counts & ranges, and returns null for vague phrases', () => {
    expect(parseBusinessYearsFromLine('Client has 5 years in business', 2026)).toEqual({ businessYears: 5, businessSince: null });
    expect(parseBusinessYearsFromLine('Established 2019 in FL', 2026)).toEqual({ businessYears: null, businessSince: 2019 });
    expect(parseBusinessYearsFromLine('Opened in 2020', 2026)).toEqual({ businessYears: null, businessSince: 2020 });
    expect(parseBusinessYearsFromLine('4 yrs', 2026)).toEqual({ businessYears: 4, businessSince: null });
    expect(parseBusinessYearsFromLine('3-5 years', 2026)).toBeNull();
    expect(parseBusinessYearsFromLine('Been running the company for a few seasons now', 2026)).toBeNull();
    expect(needsYearsExtractionFallback([{ line: 'Been running the company for a few seasons now', yearsStated: true, businessYears: null, businessSince: null }], 2026)).toBe(true);
    expect(needsYearsExtractionFallback([{ line: 'Established 2019 in FL', yearsStated: true, businessYears: null, businessSince: null }], 2026)).toBe(false);
    expect(needsYearsExtractionFallback([{ line: '4 yrs', yearsStated: true, businessYears: null, businessSince: null }], 2026)).toBe(false);
    expect(needsYearsExtractionFallback([{ line: '3-5 years', yearsStated: true, businessYears: null, businessSince: null }], 2026)).toBe(false);
  });

  test('triageNotes uses Decisions first when decisionsReady', async () => {
    const reviewNotesWithDecisions = vi.fn(async () => ({
      warnings: [{ code: 'ai.driver-exclusion', path: 'claims.text', level: 'check', msg: 'Driver exclusion noted.' }],
      results: [{ line: 'Exclude spouse from policy', yearsStated: false }],
      lines: 1,
      flagged: 1,
      tokensIn: 200,
      tokensOut: 0,
      modelCalls: 1,
    }));
    const reviewNotes = vi.fn();

    const res = await triageNotes(
      { claims: { text: 'Exclude spouse from policy' } },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions, reviewNotes },
    );

    expect(reviewNotesWithDecisions).toHaveBeenCalledTimes(1);
    expect(reviewNotes).not.toHaveBeenCalled();
    expect(res?.engine).toBe('decisions');
    expect(res?.warnings).toHaveLength(1);
  });

  test('triageNotes falls back to generative assistant when Decisions is not configured', async () => {
    const reviewNotesWithDecisions = vi.fn();
    const reviewNotes = vi.fn(async () => ({
      warnings: [{ code: 'ai.ntl', path: 'coverage.ntl', level: 'check', msg: 'NTL mentioned.' }],
      lines: 1,
      flagged: 1,
      tokensIn: 400,
      tokensOut: 50,
      modelCalls: 1,
    }));

    const res = await triageNotes(
      { claims: { text: 'Needs bobtail' } },
      { decisionsReady: false, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions, reviewNotes },
    );

    expect(reviewNotesWithDecisions).not.toHaveBeenCalled();
    expect(reviewNotes).toHaveBeenCalledTimes(1);
    expect(res?.engine).toBe('default');
    expect(res?.model).toBe('gpt-6-luna');
  });

  test('triageNotes falls back to generative assistant when Decisions errors out', async () => {
    const reviewNotesWithDecisions = vi.fn(async () => { throw new Error('501 not configured'); });
    const reviewNotes = vi.fn(async () => ({
      warnings: [],
      lines: 1,
      flagged: 0,
      tokensIn: 300,
      tokensOut: 40,
      modelCalls: 1,
    }));

    const res = await triageNotes(
      { claims: { text: 'No losses' } },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions, reviewNotes },
    );

    expect(reviewNotesWithDecisions).toHaveBeenCalledTimes(1);
    expect(reviewNotes).toHaveBeenCalledTimes(1);
    expect(res?.engine).toBe('fallback');
  });

  test('triageNotes filters out false-positive ai.years-in-business when parsed years match intakeYears and keeps mismatches', async () => {
    const today = new Date('2026-06-01T00:00:00Z');
    const reviewNotes = vi.fn();

    // Matching explicit years (5 === 5) -> filtered out
    const matchingExplicit = vi.fn(async () => ({
      warnings: [
        { line: 'Client has 5 years in business', code: 'ai.years-in-business', path: 'applicant.yearsInBusiness', level: 'check', msg: 'Years stated.' },
        { line: 'Exclude spouse from policy', code: 'ai.driver-exclusion', path: 'claims.text', level: 'check', msg: 'Driver exclusion noted.' },
      ],
      results: [
        { line: 'Client has 5 years in business', yearsStated: true, businessYears: null, businessSince: null },
      ],
      lines: 1,
      flagged: 2,
      tokensIn: 160,
      tokensOut: 0,
      modelCalls: 1,
    }));
    const rMatch = await triageNotes(
      { applicant: { yearsInBusiness: 5 }, claims: { text: 'Client has 5 years in business' } },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions: matchingExplicit, reviewNotes, today },
    );
    expect(rMatch?.engine).toBe('decisions');
    expect(rMatch?.warnings.map((w) => w.code)).toEqual(['ai.driver-exclusion']);
    expect(rMatch?.flagged).toBe(1);
    expect(reviewNotes).not.toHaveBeenCalled();

    // Matching start year (2026 - 2021 === 5 via yearsExperience) -> filtered out
    const matchingSince = vi.fn(async () => ({
      warnings: [
        { line: 'Established 2021 in FL', code: 'ai.years-in-business', path: 'applicant.yearsInBusiness', level: 'check', msg: 'Years stated.' },
      ],
      results: [
        { line: 'Established 2021 in FL', yearsStated: true, businessYears: null, businessSince: null },
      ],
      lines: 1,
      flagged: 1,
      tokensIn: 150,
      tokensOut: 0,
      modelCalls: 1,
    }));
    const rSince = await triageNotes(
      { applicant: { yearsExperience: 5 }, claims: { text: 'Established 2021 in FL' } },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions: matchingSince, reviewNotes, today },
    );
    expect(rSince?.warnings).toEqual([]);
    expect(rSince?.flagged).toBe(0);

    // Mismatching years (5 !== 2) -> warning kept
    const rMismatch = await triageNotes(
      { applicant: { yearsInBusiness: 2 }, claims: { text: 'Client has 5 years in business' } },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions: matchingExplicit, reviewNotes, today },
    );
    expect(rMismatch?.warnings.map((w) => w.code)).toEqual(['ai.years-in-business', 'ai.driver-exclusion']);
  });

  test('triageNotes and triageDriverNames preserve error.usage when Decisions fails after spending tokens and falls back', async () => {
    const failingNotesDec = vi.fn(async () => {
      const err = new Error('Decisions parse error');
      /** @type {any} */ (err).usage = { tokensIn: 190, tokensOut: 10, cachedTokens: 20, modelCalls: 1 };
      throw err;
    });
    const notesFallback = vi.fn(async () => ({
      warnings: [],
      lines: 1,
      flagged: 0,
      tokensIn: 300,
      tokensOut: 40,
      cachedTokens: 30,
      modelCalls: 1,
    }));
    const nRes = await triageNotes(
      { claims: { text: 'No losses' } },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions: failingNotesDec, reviewNotes: notesFallback },
    );
    expect(nRes?.engine).toBe('fallback');
    expect(nRes?.tokensIn).toBe(490);
    expect(nRes?.tokensOut).toBe(50);
    expect(nRes?.cachedTokens).toBe(50);
    expect(nRes?.modelCalls).toBe(2);

    const failingNamesDec = vi.fn(async () => {
      const err = new Error('Decisions parse error');
      /** @type {any} */ (err).usage = { tokensIn: 85, tokensOut: 5, modelCalls: 1 };
      throw err;
    });
    const namesFallback = vi.fn(async () => ({
      warnings: [],
      names: 1,
      flagged: 0,
      tokensIn: 210,
      tokensOut: 20,
      modelCalls: 1,
    }));
    const dRes = await triageDriverNames(
      { drivers: [{ first: 'Maria' }] },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewDriverNamesWithDecisions: failingNamesDec, reviewDriverNames: namesFallback },
    );
    expect(dRes?.engine).toBe('fallback');
    expect(dRes?.tokensIn).toBe(295);
    expect(dRes?.tokensOut).toBe(25);
    expect(dRes?.modelCalls).toBe(2);
  });

  test('triageNotes falls back for exact businessYears extraction when yearsStated fires without regex match, keeping trap warnings', async () => {
    const reviewNotesWithDecisions = vi.fn(async () => ({
      warnings: [
        { code: 'ai.years-in-business', path: 'applicant.yearsInBusiness', level: 'check', msg: 'Generic years check.' },
        { code: 'ai.prior-lapse', path: 'claims.text', level: 'check', msg: 'Prior lapse mentioned.' },
      ],
      results: [
        { line: 'Operating since last decade with a brief lapse', yearsStated: true, businessYears: null, businessSince: null },
      ],
      lines: 1,
      flagged: 1,
      tokensIn: 180,
      tokensOut: 0,
      modelCalls: 1,
    }));
    const reviewNotes = vi.fn(async () => ({
      warnings: [
        { code: 'ai.years-in-business', path: 'applicant.yearsInBusiness', level: 'check', msg: 'Exact 10 years extracted.' },
      ],
      lines: 1,
      flagged: 1,
      tokensIn: 520,
      tokensOut: 60,
      modelCalls: 1,
    }));

    const res = await triageNotes(
      { claims: { text: 'Operating since last decade with a brief lapse' } },
      { decisionsReady: true, ready: true, model: 'gpt-6-luna' },
      { reviewNotesWithDecisions, reviewNotes },
    );

    expect(reviewNotesWithDecisions).toHaveBeenCalledTimes(1);
    expect(reviewNotes).toHaveBeenCalledTimes(1);
    expect(res?.engine).toBe('fallback');
    expect(res?.warnings.map((w) => w.code)).toEqual(['ai.years-in-business', 'ai.prior-lapse']);
    expect(res?.tokensIn).toBe(700);
    expect(res?.modelCalls).toBe(2);
  });

  test('triageDriverNames uses Decisions first and falls back cleanly when unconfigured or on error', async () => {
    const dec = vi.fn(async () => ({ warnings: [], names: 2, flagged: 0, modelCalls: 1, tokensIn: 90, tokensOut: 0 }));
    const gen = vi.fn(async () => ({ warnings: [], names: 2, flagged: 0, modelCalls: 1, tokensIn: 210, tokensOut: 20 }));

    const r1 = await triageDriverNames({ drivers: [{ first: 'Maria' }] }, { decisionsReady: true, ready: true, model: 'gpt-6-luna' }, {
      reviewDriverNamesWithDecisions: dec,
      reviewDriverNames: gen,
    });
    expect(r1?.engine).toBe('decisions');
    expect(gen).not.toHaveBeenCalled();

    const r2 = await triageDriverNames({ drivers: [{ first: 'Maria' }] }, { decisionsReady: false, ready: true, model: 'gpt-6-luna' }, {
      reviewDriverNamesWithDecisions: dec,
      reviewDriverNames: gen,
    });
    expect(r2?.engine).toBe('default');
    expect(gen).toHaveBeenCalledTimes(1);

    const failingDec = vi.fn(async () => { throw new Error('timeout'); });
    const r3 = await triageDriverNames({ drivers: [{ first: 'Maria' }] }, { decisionsReady: true, ready: true, model: 'gpt-6-luna' }, {
      reviewDriverNamesWithDecisions: failingDec,
      reviewDriverNames: gen,
    });
    expect(r3?.engine).toBe('fallback');
    expect(gen).toHaveBeenCalledTimes(2);
  });
});
