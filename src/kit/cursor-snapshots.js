// @ts-check
import { loose } from './text.js';
import { perfNow, recentRequests } from './adapter.js';
import { deepQueryAll, collectControls, fieldKey, hasValue, selectedText } from './dom.js';
import { assign, agreesWith } from './apply.js';
/** @import { FillRun } from './cursor-run.js' */

// A revealed action compares each control's value by its field key and label.
export function controlSnapshot(controls) {
  return new Map(
    controls.map((control) => [
      `${fieldKey(control)}|${control.label}`,
      control.kind === 'text' ? control.el.value : selectedText(control),
    ]),
  );
}
// Each question by its field and its place among the fields of that key (`key#n`): a GEICO
// coverage row's label holds its premium, which a recalculation changes.
export function answerPlaces(controls) {
  const seen = new Map();
  return controls.map((c) => {
    const key = fieldKey(c);
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return [`${key}#${n}`, c];
  });
}
export function answerShown(c) {
  return c.kind === 'text' ? c.el.value : selectedText(c);
}
// The same answer shown, a list's several picks ("a; b") in any order: a fill reports them in
// the answer's order, the page reads them back in its own (review of PR #374).
export function sameShown(c, a, b) {
  if (c.kind === 'text') return loose(a) === loose(b);
  const picks = (v) =>
    String(v ?? '')
      .split(/;\s*/)
      .map(loose)
      .sort()
      .join(';');
  return picks(a) === picks(b);
}

/** @param {FillRun} run */
export function answerSnapshots({ plan, skippedField, state }, formUnit, givenBefore) {
  // The intake unit a form names (`formUnit`: { list, text, names, active, label }, Progressive's
  // "Questions about <driver>" on Add Driver for a driver it already has), by the words of each
  // unit's name (`names`), all of them in the form's: `index` the plan's unit when it is one of
  // those named, the only one named otherwise, null for none or several. Null when the page
  // names none (a new driver's blank form).
  function unitNamedNow() {
    const re = new RegExp(formUnit.text, 'i');
    const line = String(document.body?.innerText ?? '')
      .split(/\n+/)
      .map((l) => l.trim())
      .find((l) => re.test(l));
    if (!line) return null;
    const name = (re.exec(line)?.[1] ?? '').trim();
    const words = ` ${name.toUpperCase().replace(/[^A-Z0-9]+/g, ' ')} `;
    const all = (formUnit.names ?? []).flatMap((n, i) =>
      n.length && n.every((w) => words.includes(` ${w} `)) ? [i] : [],
    );
    // A driver whose name words another named driver's also holds (Ann Lee beside Mary Ann Lee) is not the one named.
    const most = Math.max(0, ...all.map((i) => formUnit.names[i].length));
    const named = all.filter((i) => formUnit.names[i].length === most);
    return {
      name,
      index: named.includes(formUnit.active)
        ? formUnit.active
        : named.length === 1
          ? named[0]
          : null,
    };
  }
  // Whether the field shows just what an earlier fill gave for another unit of the plan step's
  // list (`givenBefore`: field key -> { path, shown }, the panel's record of this tab's answers).
  function givenForOtherUnit(step, c) {
    // Only on a form that names its unit (`unitNames`), where a form naming another unit halts.
    if (!formUnit) return false;
    const given = givenBefore?.[fieldKey(c)];
    const unit = (path) => String(path ?? '').match(/^(vehicles|drivers|trailers)\[(\d+)\]/);
    const mine = unit(step.path);
    const theirs = unit(given?.path);
    return (
      !!mine &&
      !!theirs &&
      mine[1] === theirs[1] &&
      mine[2] !== theirs[2] &&
      given.shown != null &&
      String(given.shown) === String(answerShown(c) ?? '')
    );
  }

  // The answers on the page as a helper that redraws them is clicked (`keepAnswers`: GEICO's
  // Recalculate, W43-31): the fill's (any fill's, the page agreeing with its step) and the agent's.
  function answersNow() {
    const controls = collectControls();
    const pairs = assign(controls, plan);
    return answerPlaces(controls).flatMap(([at, c]) => {
      if (!hasValue(c)) return [];
      const step = pairs.find((p) => p.control === c)?.step;
      const agents = skippedField(c);
      const ours =
        !agents &&
        !!step &&
        step.value != null &&
        !step.ignore &&
        !step.note &&
        !step.verifyOnly &&
        agreesWith(step, c);
      return agents || ours
        ? [
            {
              at,
              stepId: ours ? step.id : null,
              shown: answerShown(c),
              label: c.label,
              key: fieldKey(c),
              kind: c.kind,
            },
          ]
        : [];
    });
  }

  // What the page did after the click of a helper that rates the answers (`keepAnswers`: GEICO's
  // Recalculate), for the usage log (W43-44, to tell a check read too early from GEICO drawing its
  // own values): each kept choice's value whenever it changed, in ms after the click; how it was
  // pressed (pressButton: 'page', 'late' or 'kit'); when the premium showed; the page's requests
  // from 10 s before the click on; and which answers the fill put back. Typed boxes are left out
  // (they may hold a client's value). `now`: the controls already read.
  function traceStart() {
    return { at: perfNow(), press: null, last: new Map(), seen: [], premiumMs: null, putBack: [] };
  }
  function traceRead(a, now = null) {
    const t = a?.trace;
    if (!t) return;
    now ??= new Map(answerPlaces(collectControls()));
    const ms = Math.round(perfNow() - t.at);
    for (const k of a.kept) {
      const c = now.get(k.at);
      if (!c || k.kind === 'text' || c.kind === 'text') continue;
      const value = answerShown(c);
      if (value === (t.last.has(k.at) ? t.last.get(k.at) : k.shown)) continue;
      t.last.set(k.at, value);
      if (t.seen.length < 120) t.seen.push({ at: k.at, ms, value });
    }
  }
  function traceEnd(a) {
    const t = a?.trace;
    if (!t) return;
    traceRead(a);
    const rel = (x) => Math.round(x - t.at);
    state.report.recalcTrace = {
      action: a.action,
      ms: rel(perfNow()),
      press: t.press,
      premiumMs: t.premiumMs,
      requests: recentRequests
        .filter((r) => r.end >= t.at - 10000)
        .slice(-40)
        .map((r) => (r.poll ? [rel(r.start), rel(r.end), 1] : [rel(r.start), rel(r.end)])),
      answers: a.kept
        .filter((k) => k.kind !== 'text')
        .map((k) => ({
          label: k.label,
          key: k.key,
          shown: k.shown,
          agents: k.stepId == null,
          seen: t.seen
            .filter((s) => s.at === k.at)
            .slice(0, 10)
            .map((s) => [s.ms, s.value]),
          putBack: t.putBack.includes(k.at),
        })),
    };
  }

  function beforeClick(action) {
    if (action.verify === 'revealed') {
      return { ...action, before: controlSnapshot(collectControls()) };
    }
    if (action.verify?.appears) {
      return { ...action, before: deepQueryAll(document, action.verify.appears).length };
    }
    if (action.keepAnswers) {
      return { ...action, kept: answersNow(), clickedAt: Date.now(), trace: traceStart() };
    }
    return action;
  }

  return { unitNamedNow, givenForOtherUnit, beforeClick, traceRead, traceEnd };
}
