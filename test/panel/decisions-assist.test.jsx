import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  assistPageWithDecisions,
  routerCardFromResult,
  runIntakeRouter,
  runVisualSafetyBrake,
} from '../../sidepanel/panel/decisions-assist.js';
import { RouterCard, routerHolder } from '../../sidepanel/panel/ai-view.jsx';

afterEach(cleanup);

describe('assistPageWithDecisions (cross-model verification & fallback)', () => {
  const sampleItem = { id: 'q0', key: 'k1', label: 'Hazmat placards', controlKind: 'radio', options: ['Yes', 'No'] };
  const sampleContext = { carrier: 'progressive', page: 'Operations', record: { operations: { hazmat: false } } };

  test('cross-model agreement preserves autoOk and sums usage counters', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      tokensIn: 500,
      tokensOut: 80,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async (sugs) => ({
      suggestions: sugs.map((s) => ({ ...s, crossModelVerified: true })),
      verifiedCount: 1,
      demotedCount: 0,
      tokensIn: 300,
      tokensOut: 10,
      modelCalls: 1,
    }));
    const suggestWithDecisions = vi.fn();

    const res = await assistPageWithDecisions(
      [sampleItem],
      sampleContext,
      { ready: true, decisionsReady: true },
      { suggest, suggestWithDecisions, verifyWithDecisions },
    );

    expect(suggest).toHaveBeenCalledTimes(1);
    expect(verifyWithDecisions).toHaveBeenCalledTimes(1);
    expect(suggestWithDecisions).not.toHaveBeenCalled();
    expect(res?.suggestions[0].autoOk).toBe(true);
    expect(res?.suggestions[0].crossModelVerified).toBe(true);
    expect(res?.tokensIn).toBe(800);
    expect(res?.modelCalls).toBe(2);
  });

  test('cross-model disagreement demotes autoOk to false', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      tokensIn: 500,
      tokensOut: 80,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async (sugs) => ({
      suggestions: sugs.map((s) => ({ ...s, autoOk: false, verified: false, crossModelVerified: false })),
      verifiedCount: 0,
      demotedCount: 1,
      tokensIn: 280,
      tokensOut: 10,
      modelCalls: 1,
    }));

    const res = await assistPageWithDecisions(
      [sampleItem],
      sampleContext,
      { ready: true, decisionsReady: true },
      { suggest, suggestWithDecisions: vi.fn(), verifyWithDecisions },
    );

    expect(res?.suggestions[0].autoOk).toBe(false);
    expect(res?.suggestions[0].crossModelVerified).toBe(false);
    expect(res?.crossModelVerified).toBe(false);
  });

  test('rethrows stale verification error with combined usage so caller discards and logs spent tokens', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      promptHash: 'abcdef123456',
      tokensIn: 500,
      tokensOut: 80,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async () => {
      const err = new Error('stale context');
      /** @type {any} */ (err).code = 'stale';
      /** @type {any} */ (err).usage = { tokensIn: 200, tokensOut: 10, modelCalls: 1 };
      throw err;
    });

    let caught = null;
    try {
      await assistPageWithDecisions(
        [sampleItem],
        sampleContext,
        { ready: true, decisionsReady: true },
        { suggest, suggestWithDecisions: vi.fn(), verifyWithDecisions },
      );
    } catch (e) {
      caught = e;
    }

    expect(caught).not.toBeNull();
    expect(/** @type {any} */ (caught).code).toBe('stale');
    expect(/** @type {any} */ (caught).promptHash).toBe('abcdef123456');
    expect(/** @type {any} */ (caught).usage).toEqual({
      tokensIn: 700,
      tokensOut: 90,
      cachedTokens: 0,
      reasoningTokens: 0,
      cacheWriteTokens: 0,
      modelCalls: 2,
    });
  });

  test('501 from Decisions proxy preserves primary result unchanged', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      tokensIn: 500,
      tokensOut: 80,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async () => {
      const err = new Error('Decisions proxy not configured (501)');
      /** @type {any} */ (err).status = 501;
      throw err;
    });

    const res = await assistPageWithDecisions(
      [sampleItem],
      sampleContext,
      { ready: true, decisionsReady: true },
      { suggest, suggestWithDecisions: vi.fn(), verifyWithDecisions },
    );

    expect(res?.suggestions[0].autoOk).toBe(true);
    expect(res?.tokensIn).toBe(500);
  });

  test('non-501 verification error fails closed by demoting autoOk while keeping suggestions visible', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      tokensIn: 500,
      tokensOut: 80,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async () => {
      const err = new Error('Upstream 503');
      /** @type {any} */ (err).status = 503;
      throw err;
    });

    const res = await assistPageWithDecisions(
      [sampleItem],
      sampleContext,
      { ready: true, decisionsReady: true },
      { suggest, suggestWithDecisions: vi.fn(), verifyWithDecisions },
    );

    expect(res?.suggestions[0].choice).toBe('No');
    expect(res?.suggestions[0].autoOk).toBe(false);
    expect(res?.crossModelVerified).toBe(false);
  });

  test('preferDecisions falls back cleanly to primary assistant on 501/error', async () => {
    const suggestWithDecisions = vi.fn(async () => {
      const err = new Error('501 not configured');
      /** @type {any} */ (err).status = 501;
      throw err;
    });
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: false }],
      tokensIn: 450,
      tokensOut: 70,
      modelCalls: 1,
    }));

    const res = await assistPageWithDecisions(
      [sampleItem],
      sampleContext,
      { ready: true, decisionsReady: true },
      { suggest, suggestWithDecisions, verifyWithDecisions: vi.fn() },
      { preferDecisions: true },
    );

    expect(suggestWithDecisions).toHaveBeenCalledTimes(1);
    expect(suggest).toHaveBeenCalledTimes(1);
    expect(res?.engine).toBe('fallback');
    expect(res?.suggestions[0].choice).toBe('No');
  });

  test('runs suggestWithDecisions directly when only Decisions is configured', async () => {
    const suggestWithDecisions = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: false }],
      tokensIn: 240,
      tokensOut: 12,
      modelCalls: 1,
    }));
    const suggest = vi.fn();

    const res = await assistPageWithDecisions(
      [sampleItem],
      sampleContext,
      { ready: false, decisionsReady: true },
      { suggest, suggestWithDecisions, verifyWithDecisions: vi.fn() },
    );

    expect(suggestWithDecisions).toHaveBeenCalledTimes(1);
    expect(suggest).not.toHaveBeenCalled();
    expect(res?.engine).toBe('decisions');
  });
});

describe('Intake Class & Carrier Appetite Router', () => {
  const sampleRoute = {
    policy: 'router-v1',
    progressiveClass: {
      choice: 'General Freight',
      top2: [
        { value: 'General Freight', probability: 0.82 },
        { value: 'Building Materials', probability: 0.11 },
      ],
      probability: 0.82,
      confidence: 0.85,
      margin: 0.71,
      uncertain: false,
    },
    geicoClass: {
      choice: 'For-Hire General Freight',
      top2: [{ value: 'For-Hire General Freight', probability: 0.79 }],
      probability: 0.79,
      confidence: 0.8,
      margin: 0.65,
      uncertain: false,
    },
    amwinsNaics: { choice: '__unsure__', top2: [], uncertain: true },
    forHireType: { choice: 'For-Hire Trucking', top2: [{ value: 'For-Hire Trucking', probability: 0.9 }], probability: 0.9 },
    cargoCategory: { choice: 'Dry Van / General Freight', top2: [{ value: 'Dry Van / General Freight', probability: 0.88 }], probability: 0.88 },
    appetite: {
      progressive: { choice: 'quote_likely' },
      geico: { choice: 'likely_referral' },
      amwins: { choice: 'likely_decline' },
    },
    recommendedCarriers: ['progressive', 'geico', 'amwins'],
    advisoryOnly: true,
  };

  test('renders quiet read-only advisory card with carrier order, top-2 classes, Dismiss, no role="status", and zero Luna strings', async () => {
    const routeIntake = vi.fn(async () => sampleRoute);
    const holder = routerHolder();
    document.body.append(holder.node);

    await runIntakeRouter({
      record: { operations: { businessClass: 'General Freight' } },
      cfg: { on: true, decisionsReady: true },
      routeIntake,
      onDismiss: () => holder.remove(),
      onCard: (card) => holder.say(card),
    });

    expect(routeIntake).toHaveBeenCalledTimes(1);
    expect(holder.isConnected).toBe(true);
    const cardEl = holder.node.querySelector('.issue.info');
    expect(cardEl).not.toBeNull();
    expect(cardEl?.getAttribute('role')).toBeNull();
    expect(holder.node.textContent).toContain('Recommended carrier order');
    expect(holder.node.textContent).toContain('1. Progressive (quote likely)');
    expect(holder.node.textContent).toContain('Progressive: General Freight (82%) · Runner-up: Building Materials (11%)');
    expect(holder.node.textContent).toContain('Nothing in client details was changed.');
    expect(holder.node.textContent).not.toMatch(/\bLuna\b/);

    const dismiss = holder.node.querySelector('button');
    expect(dismiss?.textContent).toBe('Dismiss');
    fireEvent.click(/** @type {HTMLButtonElement} */ (dismiss));
    expect(holder.isConnected).toBe(false);
  });

  test('stays silent when Decisions is unconfigured, AI is off, or routeIntake errors', async () => {
    const routeIntake = vi.fn(async () => { throw new Error('501'); });
    const onCard = vi.fn();

    expect(await runIntakeRouter({
      record: { operations: {} },
      cfg: { on: true, decisionsReady: false },
      routeIntake,
      onCard,
    })).toBeNull();
    expect(routeIntake).not.toHaveBeenCalled();

    expect(await runIntakeRouter({
      record: { operations: {} },
      cfg: { on: true, decisionsReady: true },
      routeIntake,
      onCard,
    })).toBeNull();
    expect(routeIntake).toHaveBeenCalledTimes(1);
    expect(onCard).not.toHaveBeenCalled();

    expect(routerCardFromResult(null)).toBeNull();
    const { container } = render(<RouterCard card={null} />);
    expect(container.childElementCount).toBe(0);
  });
});

describe('runVisualSafetyBrake (opt-in fail-closed)', () => {
  test('skips capture and API call when multimodalEnabled is not true', async () => {
    const captureScreenshot = vi.fn();
    const checkScreenSafety = vi.fn();

    const out = await runVisualSafetyBrake({
      captureScreenshot,
      context: { carrier: 'progressive', page: 'Rates' },
      cfg: { decisionsReady: true, multimodalEnabled: false },
      checkScreenSafety,
    });

    expect(out).toEqual({ skipped: true, safe: true, halt: false, screenState: null, reason: 'multimodal_disabled' });
    expect(captureScreenshot).not.toHaveBeenCalled();
    expect(checkScreenSafety).not.toHaveBeenCalled();
  });

  test('halts fail-closed on unsafe screen state', async () => {
    const captureScreenshot = vi.fn(async () => 'data:image/png;base64,AAAA');
    const checkScreenSafety = vi.fn(async () => ({
      safe: false,
      halt: true,
      screenState: 'stop_payment_or_bind',
      reason: 'Payment or bind screen detected.',
    }));

    const out = await runVisualSafetyBrake({
      captureScreenshot,
      context: { carrier: 'geico', page: 'Payment' },
      cfg: { decisionsReady: true, multimodalEnabled: true },
      checkScreenSafety,
    });

    expect(captureScreenshot).toHaveBeenCalledTimes(1);
    expect(checkScreenSafety).toHaveBeenCalledWith('AAAA', 'image/png', { carrier: 'geico', page: 'Payment' }, expect.anything(), {
      multimodalEnabled: true,
      isStale: undefined,
    });
    expect(out.safe).toBe(false);
    expect(out.halt).toBe(true);
    expect(out.screenState).toBe('stop_payment_or_bind');
  });

  test('halts fail-closed when screenshot capture fails or checkScreenSafety throws', async () => {
    const out1 = await runVisualSafetyBrake({
      captureScreenshot: async () => { throw new Error('tab hidden'); },
      context: { carrier: 'geico', page: 'Rates' },
      cfg: { decisionsReady: true, multimodalEnabled: true },
      checkScreenSafety: vi.fn(),
    });
    expect(out1.safe).toBe(false);
    expect(out1.halt).toBe(true);
    expect(out1.reason).toBe('screenshot_unavailable');

    const out2 = await runVisualSafetyBrake({
      captureScreenshot: async () => ({ imageBase64: 'BBBB', mimeType: 'image/jpeg' }),
      context: { carrier: 'geico', page: 'Rates' },
      cfg: { decisionsReady: true, multimodalEnabled: true },
      checkScreenSafety: async () => { throw new Error('network timeout'); },
    });
    expect(out2.safe).toBe(false);
    expect(out2.halt).toBe(true);
    expect(out2.reason).toBe('safety_check_failed');
  });

  test('allows continuing when opted in and screen is confirmed safe', async () => {
    const out = await runVisualSafetyBrake({
      captureScreenshot: async () => ({ imageBase64: 'CCCC', mimeType: 'image/png' }),
      context: { carrier: 'progressive', page: 'Vehicles' },
      cfg: { decisionsReady: true, multimodalEnabled: true },
      checkScreenSafety: async () => ({ safe: true, halt: false, screenState: 'normal_form' }),
    });

    expect(out).toEqual({ skipped: false, safe: true, halt: false, screenState: 'normal_form', reason: null });
  });
});
