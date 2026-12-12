// @ts-check

export function rowMatching(humanize) {
  const unitNoun = (list) =>
    ({ vehicles: 'vehicle', drivers: 'driver', trailers: 'trailer' })[list] ?? 'unit';

  // What the agent is told about a held unit form: the unit by its place in the intake's list,
  // never by its VIN or name.
  function heldFormNote(u) {
    const noun = unitNoun(u.list);
    const which =
      u.boundTo != null
        ? `This form was filled for ${noun} ${Number(u.boundTo) + 1}, and the panel has ${noun} ${Number(u.active) + 1} picked`
        : `This form may be another ${noun}'s than ${noun} ${Number(u.active) + 1}, which was filled on an earlier form`;
    if (u.count <= 1)
      return `${which}. The intake lists ${u.count === 1 ? `one ${noun}` : `no ${noun}s`}: answer this form yourself.`;
    // A form filled for one unit stays held once the agent picks the unit it is really about: the
    // note says both ways out, as only the agent can tell whose it is.
    if (u.boundTo == null)
      return `${which}: pick the ${noun} this form is about in the panel, then Fill again.`;
    const filledFor = `${noun} ${Number(u.boundTo) + 1}`;
    return `${which}: if it is ${filledFor}'s, pick ${filledFor} in the panel, then Fill again; if it is ${noun} ${Number(u.active) + 1}'s, correct its answers yourself.`;
  }

  // Letters and digits only, uppercase: how a witness value (a VIN) compares with the page's.
  const idText = (v) =>
    String(v ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  // The unit a witness path names ("vehicles[1].vin": vehicle 2), and what the witness is (VIN).
  const unitName = (path) => {
    const m = String(path ?? '').match(/^(\w+?)s?\[(\d+)\]/);
    return m ? `${m[1]} ${Number(m[2]) + 1}` : 'this unit';
  };
  const witnessName = (w) => {
    const k =
      String(w.path ?? '')
        .split('.')
        .pop() ?? '';
    return k.length <= 3 ? k.toUpperCase() : humanize(k);
  };

  // Of the rows of a repeated question (one control each), the one whose row holds the step's
  // witness: a control matching `witness.selector` (AmWINS' [data-id="vin"]) reading as
  // `witness.value`. A control's row is its nearest ancestor holding a witness control, which
  // must be the only one there (higher up is the whole panel). No row reading as the unit (the
  // import hasn't landed, or rejected its VIN; the intake has no VIN for it), or two (two rows
  // with one VIN), is no row: the unit stays the agent's.
  function witnessRow(candidates, witness) {
    const want = idText(witness.value);
    if (!want) return null;
    const rows = candidates.filter((x) => rowWitnessOf(x, witness)?.value === want);
    return rows.length === 1 ? rows[0] : null;
  }

  // A control's row's witness control and what it reads (letters and digits), or null when the
  // nearest ancestor holding a witness control holds two (the whole panel) or there is none.
  function rowWitnessOf(x, witness) {
    for (let p = x.el; p && p !== document; p = p.parentElement) {
      let found;
      try {
        found = [...p.querySelectorAll(witness.selector)];
      } catch {
        return null;
      }
      if (!found.length) continue;
      return found.length === 1 ? { el: found[0], value: idText(found[0].value) } : null;
    }
    return null;
  }

  // The one row naming this vehicle best: at least two of its year, make and model as whole
  // words, also when the intake gives only one of them. Two rows that fit equally well (two
  // identical vans) are the agent's.
  function score(row, hint) {
    const caption = ` ${row.vehicle ?? ''} `;
    return hint.filter((word) => caption.includes(` ${word} `)).length;
  }

  function captionMatches(rows, hint) {
    let best = 0;
    const top = [];
    for (const row of rows) {
      const matches = score(row, hint);
      if (matches < 2 || matches < best) continue;
      if (matches > best) {
        best = matches;
        top.length = 0;
      }
      top.push(row);
    }
    return { best, top };
  }

  // Matches a per-unit step to its row on a multi-unit page (Progressive CoveragesRates).
  // Disambiguates by exact normalized VIN (`vehicleId`, >= 11 chars) when one visible row carries
  // it and no rival step shares that VIN; otherwise falls back to `vehicleHint` (`captionMatches`) as
  // long as no rival step ties or beats its caption score or uniquely claims that row by VIN.
  function matchedVehicleRow(rows, step, steps, found, tiedCandidates) {
    const rivalsFor = (row) =>
      steps.filter(
        (other) => other !== step && other.activeVehicle != null && found.get(other)?.includes(row),
      );
    const wantId = idText(step.vehicleId);
    if (wantId.length >= 11) {
      const byId = rows.filter((row) => idText(row.vehicleId) === wantId);
      if (byId.length) {
        if (
          byId.length === 1 &&
          !rivalsFor(byId[0]).some((other) => idText(other.vehicleId) === wantId)
        ) {
          return byId[0];
        }
        if (step.unit) tiedCandidates.push({ unit: step.unit, rows: byId });
        return null;
      }
    }
    const hint = step.vehicleHint;
    if (!hint) return null;
    const { best, top } = captionMatches(rows, hint);
    if (!top.length) return null;
    const tied = [];
    for (const row of top) {
      const rowId = idText(row.vehicleId);
      const rivals = rivalsFor(row);
      if (rowId.length >= 11 && rivals.some((other) => idText(other.vehicleId) === rowId)) continue;
      let rivalBest = 0;
      for (const other of rivals) {
        if (other.vehicleHint) rivalBest = Math.max(rivalBest, score(row, other.vehicleHint));
      }
      if (top.length === 1 && rivalBest < best) return row;
      // Rows on which an unmatched per-unit step genuinely tied (same VIN or full-hint caption tie
      // with no higher-scoring rival and no conflicting VIN): excludes unrelated missing units that
      // only share year + make with a tied row.
      if (!step.unit || best !== hint.length || rivalBest > best) continue;
      if (wantId.length >= 11 && rowId.length >= 11 && rowId !== wantId) continue;
      tied.push({ row, rivalBest });
    }
    if (tied.length > 1 || tied[0]?.rivalBest === best) {
      tiedCandidates.push({ unit: step.unit, rows: tied.map(({ row }) => row) });
    }
    return null;
  }

  const unmatchedRowNote = (step) =>
    `${step.name}: this row's vehicle matches none of the intake's vehicles and trailers (or two of them alike), so it wasn't filled. Answer it yourself.`;

  // The row of a per-unit step among rows naming their unit: the one naming the step's unit best
  // (captionMatches), unless another unit asked the same question names it as well or better (two
  // units alike, or the step's own unit missing from the rows): then no unit's, and the agent's.
  function namedRow(rows, step, steps) {
    const { best, top } = captionMatches(rows, step.vehicleHint);
    if (top.length !== 1) return null;
    const [row] = top;
    const rivals = steps.filter(
      (t) => t !== step && t.selector === step.selector && t.activeVehicle != null && t.vehicleHint,
    );

    return rivals.some((other) => score(row, other.vehicleHint) >= best) ? null : row;
  }

  const notes = { heldFormNote, unitName, unitNoun, unmatchedRowNote, witnessName };
  return { idText, matchedVehicleRow, witnessRow, rowWitnessOf, namedRow, notes };
}
