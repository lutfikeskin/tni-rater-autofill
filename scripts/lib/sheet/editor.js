// Each edit updates a single question or quote and notifies the sheet after confirmation.
export function createAnswerEditor(draft, el, refresh) {
  const { questions, cells, decisions, KINDS, kindOf, proposal, stamp } = draft;
  function editor(d, { question = null, cell = null }) {
    const box = el('div', { class: 'editor' });
    const options = (question ?? questions.get(cell.question)).options ?? [];
    const kinds = question
      ? Object.keys(KINDS).filter((k) => k !== 'listed' || question.group === 'derived')
      : ['value', 'fromIntake', 'agent', 'na'];
    const current = d.listed ? 'listed' : kindOf(d.answer);
    const sel = el(
      'select',
      { 'aria-label': 'Kind of answer' },
      kinds.map((k) => el('option', { value: k, selected: k === current }, KINDS[k])),
    );
    const listId = `o${Math.random().toString(36).slice(2)}`;
    const val = el('input', {
      type: 'text',
      list: options.length ? listId : null,
      placeholder: options.length ? 'pick or type the option' : 'the answer',
      value: current === 'value' ? String(d.answer.value) : '',
    });
    const path = el('input', {
      type: 'text',
      list: 'paths',
      placeholder: 'record path, e.g. drivers[].dob',
      value: current === 'fromIntake' ? d.answer.fromIntake : '',
    });
    const states = el('input', {
      type: 'text',
      placeholder: 'states (blank: all), e.g. FL, GA',
      value: (d.states ?? []).join(', '),
    });
    const confirm = el('input', { type: 'checkbox', checked: d.confirmed });
    const show = () => {
      const k = sel.value;
      val.classList.toggle('hidden', k !== 'value');
      path.classList.toggle('hidden', k !== 'fromIntake');
      states.classList.toggle('hidden', !question || k !== 'value');
    };
    const change = () => {
      const k = sel.value;
      const wasListed = d.listed;
      if (k === 'value') {
        if (!val.value.trim()) return show();
        const raw = val.value.trim();
        d.answer = {
          value:
            typeof d.answer?.value === 'number' && String(d.answer.value) === raw
              ? d.answer.value
              : raw,
        };
      } else if (k === 'fromIntake') {
        if (!/^[A-Za-z_]\w*(\[\d*\])?(\.[A-Za-z_]\w*(\[\d*\])?)*$/.test(path.value.trim()))
          return show();
        d.answer = { fromIntake: path.value.trim() };
      } else if (k === 'listed') d.answer = { perQuote: true };
      else d.answer = { [k]: true };
      d.listed = k === 'listed';
      d.states =
        question && k === 'value'
          ? states.value
              .split(/[\s,]+/)
              .map((s) => s.trim().toUpperCase())
              .filter((s) => /^[A-Z]{2}$/.test(s))
          : undefined;
      // Leaving "as listed" drops the quote entries it froze.
      if (question && wasListed && !d.listed)
        for (const id of question.cells)
          if (decisions.c[id].frozen) decisions.c[id] = proposal(cells.get(id));
      d.edited = true;
      if (!stamp(d)) return;
      refresh();
    };
    sel.addEventListener('change', () => {
      show();
      if (!['value', 'fromIntake'].includes(sel.value)) change();
    });
    for (const i of [val, path, states]) i.addEventListener('change', change);
    confirm.addEventListener('change', () => {
      if (confirm.checked) {
        if (!stamp(d)) {
          confirm.checked = false;
          return;
        }
      } else {
        d.confirmed = false;
      }
      refresh();
    });
    box.append(sel, val, path, states);
    if (options.length)
      box.append(
        el(
          'datalist',
          { id: listId },
          options.map((o) => el('option', { value: o })),
        ),
      );
    box.append(
      el(
        'div',
        { class: 'line' },
        el('label', {}, confirm, ' Confirmed'),
        d.confirmed
          ? el(
              'span',
              { class: 'stamp' },
              `${d.proposed ? 'as proposed' : 'decided'} · ${d.by ?? ''} ${d.date ?? ''}`,
            )
          : el('span', { class: 'stamp' }, d.answer ? 'proposal' : 'choose an answer'),
      ),
    );
    show();
    return box;
  }

  return editor;
}
