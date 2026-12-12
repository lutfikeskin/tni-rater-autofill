// A sheet owns one draft, also used when loading a key or resuming in this browser.
export function createReviewDraft(model, by) {
  const questions = new Map(model.questions.map((q) => [q.id, q]));
  const cells = new Map(model.cells.map((c) => [c.id, c]));
  // One copy of unsaved answers for every sheet, kept as a key: a sheet made again (after adding PDFs)
  // takes back what was decided, question by question and quote by quote. Saving clears it.
  const STORE = 'tni-answer-key:unsaved';
  const KINDS = {
    value: 'This answer',
    fromIntake: "The intake's answer at",
    agent: "The agent's (client fact or attestation)",
    na: 'Not applicable',
    perQuote: 'Depends on the client (decide per quote in C)',
    listed: "Its rule's answer for each quote, as listed",
  };
  const today = () => new Date().toISOString().slice(0, 10);
  const kindOf = (a) => (a ? Object.keys(a).find((k) => k in KINDS) : null);
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  // Decisions: the proposals, then a loaded key, then this browser's unsaved copy. `edited`: the
  // reviewer changed or typed the answer; one confirmed without that is `proposed` in the key.
  const decisions = { q: {}, c: {} };
  let extra;
  function proposal(row) {
    return { ...clone(row.proposal), confirmed: false, edited: false };
  }
  function confirmed(entry) {
    return {
      answer: clone(entry.answer),
      confirmed: true,
      edited: !entry.proposed,
      proposed: !!entry.proposed,
      by: entry.by,
      date: entry.date,
    };
  }
  function fresh() {
    decisions.q = {};
    decisions.c = {};
    extra = { questions: {}, quotes: {} };
    for (const q of model.questions) decisions.q[q.id] = proposal(q);
    for (const c of model.cells) decisions.c[c.id] = proposal(c);
  }
  // A key's entries onto this sheet's rows, by question and by quote; the rest kept as they are.
  function applyKey(key) {
    if (!key || key.kind !== 'tni-answer-key' || key.version !== 1)
      throw new Error('Not an answer key (kind tni-answer-key, version 1).');
    let n = 0;
    for (const [id, e] of Object.entries(key.questions ?? {})) {
      n++;
      if (!decisions.q[id]) {
        extra.questions[id] = e;
        continue;
      }
      decisions.q[id] = { ...confirmed(e), states: e.states ?? undefined, listed: !!e.listed };
    }
    for (const [intake, cells] of Object.entries(key.quotes ?? {})) {
      for (const [cell, e] of Object.entries(cells ?? {})) {
        n++;
        const id = `${intake}|${cell}`;
        if (!decisions.c[id]) {
          (extra.quotes[intake] ??= {})[cell] = e;
          continue;
        }
        decisions.c[id] = { ...confirmed(e), frozen: !!e.listed };
      }
      if (!model.intakes.some((i) => i.id === intake)) extra.quotes[intake] ??= {};
    }
    return n;
  }
  function keep() {
    try {
      localStorage.setItem(
        STORE,
        JSON.stringify({ key: buildKey(), by: by.value, at: new Date().toISOString() }),
      );
    } catch {
      /* not kept: Save key.json */
    }
  }
  function forget() {
    try {
      localStorage.removeItem(STORE);
    } catch {
      /* nothing kept */
    }
  }
  // This browser's unsaved answers, merged over the sheet's: { entries, at } or null.
  function restore() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE) ?? 'null');
      if (!s?.key) return null;
      if (s.by && !by.value) by.value = s.by;
      return { entries: applyKey(s.key), at: s.at };
    } catch {
      return null;
    }
  }

  // A row is confirmed only with an answer (a pick with no proposal waits for one) and the reviewer's initials.
  const answered = (a) => {
    const k = kindOf(a);
    return k === 'value'
      ? String(a.value).trim() !== ''
      : k === 'fromIntake'
        ? !!a.fromIntake
        : !!k;
  };
  function stamp(d, quiet = false) {
    if (!answered(d.answer)) {
      if (!quiet) alert('Choose an answer first.');
      return false;
    }
    if (!by.value.trim()) {
      alert('Enter your initials as reviewer first.');
      by.focus();
      return false;
    }
    d.confirmed = true;
    d.proposed = !d.edited;
    d.by = by.value.trim();
    d.date = today();
    return true;
  }

  function decision(d, answer, listed, states = null) {
    return {
      answer,
      ...(states?.length ? { states } : {}),
      ...(listed ? { listed: true } : {}),
      ...(d.proposed ? { proposed: true } : {}),
      by: d.by,
      date: d.date,
    };
  }

  function buildKey() {
    const key = {
      kind: 'tni-answer-key',
      version: 1,
      saved: new Date().toISOString(),
      questions: clone(extra.questions),
      quotes: clone(extra.quotes),
    };
    for (const i of model.intakes) key.quotes[i.id] ??= {};
    for (const q of model.questions) {
      const d = decisions.q[q.id];
      if (!d.confirmed) continue;
      const kind = kindOf(d.answer);
      key.questions[q.id] = {
        ...decision(d, d.answer, d.listed, kind === 'value' ? d.states : null),
        carrier: q.carrier,
        page: q.page + (q.step ? ` › ${q.step}` : ''),
        label: q.label,
      };
      // A rule's answers confirmed as listed: each quote's becomes its entry (unless decided apart).
      if (d.listed) {
        for (const id of q.cells) {
          const c = cells.get(id);
          if (decisions.c[id].confirmed || !c.frozen) continue;
          key.quotes[c.intake][c.cell] = decision(d, c.frozen, true);
        }
      }
    }
    for (const c of model.cells) {
      const d = decisions.c[c.id];
      if (!d.confirmed) continue;
      key.quotes[c.intake][c.cell] = decision(d, d.answer, d.frozen);
    }
    return key;
  }

  return {
    model,
    questions,
    cells,
    decisions,
    KINDS,
    kindOf,
    proposal,
    fresh,
    applyKey,
    keep,
    forget,
    restore,
    stamp,
    buildKey,
  };
}
