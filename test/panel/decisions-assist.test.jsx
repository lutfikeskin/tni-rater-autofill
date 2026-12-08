import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import {
  assistPageWithDecisions,
  routerCardFromResult,
  runIntakeRouter,
} from '../../sidepanel/panel/decisions-assist.js';
import { RouterCard, routerHolder } from '../../sidepanel/panel/ai-view.jsx';
import { mountChecks } from '../../sidepanel/panel/checks-view.jsx';
import { panelStore } from '../../sidepanel/panel/state-store.js';

afterEach(cleanup);

describe('assistPageWithDecisions (fast Decisions verification & fallback)', () => {
  const sampleItem = { id: 'q0', key: 'k1', label: 'Hazmat placards', controlKind: 'radio', options: ['Yes', 'No'] };
  const sampleContext = { carrier: 'progressive', page: 'Operations', record: { operations: { hazmat: false } } };

  test('the ai_context capture goes to the Luna and Decisions page calls, never to the cross-check', async () => {
    const capture = vi.fn();
    const suggest = vi.fn(async (..._args) => ({ suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: false }] }));
    const suggestWithDecisions = vi.fn(async (..._args) => { throw Object.assign(new Error('Decisions unavailable'), { status: 501 }); });
    const verifyWithDecisions = vi.fn(async (...args) => ({ suggestions: args[0] }));
    const deps = { suggest, suggestWithDecisions, verifyWithDecisions };

    await assistPageWithDecisions([sampleItem], sampleContext, { ready: true }, deps, { capture });
    expect(suggest.mock.calls[0][3].capture).toBe(capture);

    await assistPageWithDecisions([sampleItem], sampleContext, { ready: true, decisionsReady: true }, deps, { capture, preferDecisions: true });
    expect(suggestWithDecisions.mock.calls[0][3].capture).toBe(capture);
    expect(suggest.mock.calls[1][3].capture).toBe(capture);

    const alone = vi.fn(async (..._args) => ({ suggestions: [] }));
    await assistPageWithDecisions([sampleItem], sampleContext, { decisionsReady: true }, { ...deps, suggestWithDecisions: alone }, { capture });
    expect(alone.mock.calls[0][3].capture).toBe(capture);
    expect(suggest).toHaveBeenCalledTimes(2);

    // The cross-check's verdicts are logged from the result (assistant.js), not by a capture.
    suggest.mockResolvedValueOnce({ suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true }] });
    await assistPageWithDecisions([sampleItem], sampleContext, { ready: true, decisionsReady: true }, deps, { capture });
    expect(verifyWithDecisions.mock.calls[0][3].capture).toBeUndefined();
  });

  test('verification agreement preserves autoOk and sums usage counters', async () => {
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
      tokensOut: 0,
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
    expect(res?.crossModelVerified).toBe(true);
    expect(res?.tokensIn).toBe(800);
    expect(res?.modelCalls).toBe(2);
  });

  test('verification disagreement demotes autoOk to false and sets top-level crossModelVerified to false', async () => {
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
      tokensOut: 0,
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

  test('rethrows stale verification error with combined usage and promptHash so caller discards and logs spent tokens', async () => {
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
      /** @type {any} */ (err).usage = { tokensIn: 200, tokensOut: 0, modelCalls: 1 };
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
      tokensOut: 80,
      cachedTokens: 0,
      reasoningTokens: 0,
      cacheWriteTokens: 0,
      modelCalls: 2,
    });
  });

  test('501 or 404 from Decisions proxy preserves primary result unchanged', async () => {
    for (const status of [501, 404]) {
      const suggest = vi.fn(async () => ({
        suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
        tokensIn: 500,
        tokensOut: 80,
        modelCalls: 1,
      }));
      const verifyWithDecisions = vi.fn(async () => {
        const err = new Error(`Decisions proxy unavailable (${status})`);
        /** @type {any} */ (err).status = status;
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
    }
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

  test('non-stale verification error with error.usage merges spent tokens alongside demoted suggestions', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      tokensIn: 500,
      tokensOut: 80,
      cachedTokens: 100,
      reasoningTokens: 20,
      cacheWriteTokens: 10,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async () => {
      const err = new Error('Malformed JSON after Decisions response');
      /** @type {any} */ (err).usage = {
        tokensIn: 240,
        tokensOut: 12,
        cachedTokens: 40,
        reasoningTokens: 5,
        cacheWriteTokens: 0,
        modelCalls: 1,
      };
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
    expect(res?.suggestions[0].crossModelVerified).toBe(false);
    expect(res?.crossModelVerified).toBe(false);
    expect(res?.tokensIn).toBe(740);
    expect(res?.tokensOut).toBe(92);
    expect(res?.cachedTokens).toBe(140);
    expect(res?.reasoningTokens).toBe(25);
    expect(res?.cacheWriteTokens).toBe(10);
    expect(res?.modelCalls).toBe(2);
  });

  test('transient error whose message mentions 404 without numeric status 404/501 still demotes autoOk', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      tokensIn: 500,
      tokensOut: 80,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async () => {
      const err = new Error('Transient gateway timeout on request 404');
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
    expect(res?.suggestions[0].crossModelVerified).toBe(false);
    expect(res?.crossModelVerified).toBe(false);
  });

  test('missing or non-array verified.suggestions fails closed by demoting autoOk', async () => {
    const suggest = vi.fn(async () => ({
      suggestions: [{ id: 'q0', choice: 'No', leave: false, autoOk: true, verified: true }],
      tokensIn: 500,
      tokensOut: 80,
      modelCalls: 1,
    }));
    const verifyWithDecisions = vi.fn(async () => ({
      suggestions: null,
      tokensIn: 200,
      tokensOut: 0,
      modelCalls: 1,
    }));

    const res = await assistPageWithDecisions(
      [sampleItem],
      sampleContext,
      { ready: true, decisionsReady: true },
      { suggest, suggestWithDecisions: vi.fn(), verifyWithDecisions },
    );

    expect(res?.suggestions[0].choice).toBe('No');
    expect(res?.suggestions[0].autoOk).toBe(false);
    expect(res?.suggestions[0].crossModelVerified).toBe(false);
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
      tokensOut: 0,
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

  test('renders quiet read-only advisory card with carrier order, top-2 classes, Dismiss, no role="status", no [object Object], and zero Luna strings', async () => {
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
    expect(holder.node.textContent).not.toContain('[object Object]');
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

  test('routerHolder mounted inside #check-view outside #warnings survives Checks focus/all-checks toggles and unmounts cleanly', () => {
    const checkView = document.createElement('section');
    checkView.id = 'check-view';
    document.body.append(checkView);
    panelStore.setState({
      checksAll: false,
      intake: { stats: { filled: 10 } },
      detailsOpen: false,
      checks: {
        title: 'Check the intake',
        sub: '2 items to check',
        cards: [
          { i: 0, done: false, title: 'Years in business', msg: 'Confirm years', lookRight: () => {} },
          { i: 1, done: false, title: 'Cargo', msg: 'Confirm cargo', lookRight: () => {} },
        ],
        cleanup: [],
        later: () => {},
      },
    }, true);

    mountChecks(checkView, {
      openDetails: () => {},
      showAll: () => panelStore.setState({ checksAll: true }),
      showOne: () => panelStore.setState({ checksAll: false }),
    });

    const holder = routerHolder();
    checkView.prepend(holder.node);
    holder.say(routerCardFromResult(sampleRoute, { onDismiss: () => holder.remove() }));

    expect(holder.isConnected).toBe(true);
    expect(checkView.querySelector('#warnings .router-holder')).toBeNull();
    expect(checkView.querySelector(':scope > .router-holder')).toBe(holder.node);

    // Toggle focus mode -> full-list mode -> focus mode: router card stays connected.
    fireEvent.click(/** @type {HTMLButtonElement} */ (checkView.querySelector('#see-all-checks')));
    expect(holder.isConnected).toBe(true);
    expect(checkView.querySelector('#one-check-mode')).not.toBeNull();
    expect(holder.node.textContent).toContain('Recommended carrier order');

    fireEvent.click(/** @type {HTMLButtonElement} */ (checkView.querySelector('#one-check-mode')));
    expect(holder.isConnected).toBe(true);
    expect(holder.node.textContent).toContain('Recommended carrier order');

    // Removing unmounts cleanly and is idempotent.
    holder.remove();
    holder.remove();
    expect(holder.isConnected).toBe(false);
    checkView.remove();
  });
});
