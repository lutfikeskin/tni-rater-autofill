// Read the current draft to display questions, quotes and the agent's final answers.
export function createReviewRows(draft, el, editor, refresh) {
  const { model, questions, cells, decisions, KINDS, kindOf, stamp } = draft;
  const intakeOf = new Map(model.intakes.map((i) => [i.id, i]));
  function summaryOf(d) {
    const k = d.listed ? 'listed' : kindOf(d.answer);
    if (k === 'value')
      return `"${d.answer.value}"${d.states?.length ? ` in ${d.states.join(', ')}` : ''}`;
    if (k === 'fromIntake') return `the intake's ${d.answer.fromIntake}`;
    return KINDS[k] ?? '?';
  }

  const chips = (list, cls = '') =>
    list.length
      ? list.map((t) =>
          el(
            'span',
            { class: `chip ${/standard/.test(t.text) ? 'standard' : cls}` },
            `${t.text}${t.n > 1 ? ` ×${t.n}` : ''}`,
          ),
        )
      : el('span', { class: 'empty' }, 'none');
  const where = (q) => `${q.carrier} · ${q.page}${q.step ? ` › ${q.step}` : ''}`;
  const quoteName = (c) => {
    const i = intakeOf.get(c.intake);
    return `${i.short} ${c.state ?? ''}${c.unit ? ` · ${c.unit}` : ''}`;
  };

  function quoteTable(q, open) {
    const quotes = q.cells.map((id) => cells.get(id));
    const rows = quotes.map((c) =>
      el(
        'tr',
        {},
        el('td', {}, quoteName(c)),
        el(
          'td',
          {},
          c.today.text ?? '',
          c.today.source ? el('span', { class: 'k' }, ` (${c.today.source})`) : '',
        ),
        el('td', {}, c.agent ?? el('span', { class: 'k' }, '—')),
        el(
          'td',
          {},
          c.values.length
            ? c.values.map(([p, v]) => el('div', {}, el('span', { class: 'k' }, `${p} = `), v))
            : el('span', { class: 'k' }, '—'),
        ),
        el('td', {}, c.attention.length ? el('span', { class: 'chip warn' }, 'in C') : ''),
      ),
    );
    const t = el(
      'table',
      { class: 'quotes' },
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          ['Quote', "Today's rules", "Agent's final answer", 'Intake', ''].map((h) =>
            el('th', {}, h),
          ),
        ),
      ),
      el('tbody', {}, rows),
    );
    return el(
      'details',
      { open },
      el(
        'summary',
        {},
        `${quotes.length} answer${quotes.length === 1 ? '' : 's'} in ${q.quotes} quote${q.quotes === 1 ? '' : 's'}`,
      ),
      t,
    );
  }

  function questionText(q, showRemaining) {
    const label = el('div', { class: 'q' }, q.label || el('span', { class: 'empty' }, '(no text)'));
    if (!q.options?.length) return [label];
    const more = showRemaining && q.options.length > 14 ? ` · … ${q.options.length - 14} more` : '';
    return [
      label,
      el('div', { class: 'opts' }, `Options: ${q.options.slice(0, 14).join(' · ')}${more}`),
    ];
  }
  function fact(label, ...values) {
    return el('div', {}, el('span', { class: 'k' }, label), ...values);
  }

  function questionRow(q) {
    const d = decisions.q[q.id];
    return el(
      'div',
      { class: `row${d.confirmed ? ' confirmed' : ''}`, 'data-q': q.id },
      el(
        'div',
        {},
        el(
          'div',
          { class: 'where' },
          where(q),
          ` · ${q.kind ?? '?'}${q.rule ? ` · rule ${q.rule}` : ''}`,
        ),
        ...questionText(q, true),
        el(
          'div',
          { class: 'facts' },
          fact("Today's rules: ", chips(q.today)),
          fact("Agents' final answers: ", chips(q.agents)),
        ),
        q.choose ? chooser(q, d) : null,
        quoteTable(q, q.group === 'mapping' || q.group === 'derived'),
      ),
      editor(d, { question: q }),
    );
  }

  // A standard the agents answered otherwise: no answer is preselected; one click takes either.
  function chooser(q, d) {
    const take = (value) => () => {
      d.answer = { value };
      d.listed = false;
      d.edited = true;
      if (stamp(d)) {
        refresh();
      }
    };
    const picks = [
      [q.choose.rules, "today's rules"],
      ...q.choose.agents
        .filter((a) => a.text !== 'other typed text')
        .map((a) => [a.text, `agents, ${a.n} quote${a.n === 1 ? '' : 's'}`]),
    ];
    return el(
      'div',
      { class: 'why' },
      'Agents answered otherwise: choose. ',
      picks.map(([value, who]) =>
        el('button', { type: 'button', onclick: take(value) }, `"${value}" (${who})`),
      ),
      ' ',
      q.choose.agents.some((a) => a.text === 'other typed text')
        ? 'An agent typed something else.'
        : '',
    );
  }

  function cellRow(c) {
    const d = decisions.c[c.id];
    const q = questions.get(c.question);
    const qd = decisions.q[q.id];
    return el(
      'div',
      { class: `row attention${d.confirmed ? ' confirmed' : ''}`, 'data-c': c.id },
      el(
        'div',
        {},
        el('div', { class: 'where' }, where(q), ' · ', el('b', {}, quoteName(c))),
        ...questionText(q, false),
        c.attention.length
          ? el('div', { class: 'why' }, `Here because: ${c.attention.join('; ')}.`)
          : null,
        el(
          'div',
          { class: 'facts' },
          fact("Today's rules: ", c.today.text ?? '', c.today.source ? ` (${c.today.source})` : ''),
          fact("Agent's final answer: ", c.agent ?? '—'),
          fact(
            'Intake: ',
            c.values.length ? c.values.map(([p, v]) => `${p} = ${v}`).join(' · ') : '—',
          ),
          fact("The question's row: ", `${summaryOf(qd)}${qd.confirmed ? '' : ' (proposal)'}`),
        ),
      ),
      editor(d, { cell: c }),
    );
  }

  return { questionRow, cellRow };
}
