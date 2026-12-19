// @ts-check
// A rule's patterns (`re`, `ex`, and an option rule's `not`, `prefer`, `fallback`, `firstNot`),
// compiled once for the kit's life, not on every assign and every option (audit 2026-11-07,
// ENG-16: assign runs several times a round). Case-insensitive and never global, so a shared one
// keeps no state between tests (no lastIndex). The rules are a fixed set; the cap only guards
// against an unbounded one.
const RULE_REGEX_MAX = 2000;
/** @type {Map<string, RegExp>} */
const ruleRegexes = new Map();
/** @param {string} source @returns {RegExp} */
export function ruleRegex(source) {
  let re = ruleRegexes.get(source);
  if (!re) {
    if (ruleRegexes.size >= RULE_REGEX_MAX) ruleRegexes.clear();
    re = new RegExp(source, 'i');
    ruleRegexes.set(source, re);
  }
  return re;
}

export function optionMatching({ squash, STATE_NAMES, isPlaceholderOption, optionsOf }) {
  // ---------------------------------------------------------------------------------------------
  // Choosing dropdown / radio options

  function moneyTokens(s) {
    const out = [];
    for (const m of String(s).matchAll(
      /\$?\s*(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(k|m|mm|million|thousand)?\b/gi,
    )) {
      let n = parseFloat(m[1].replace(/,/g, ''));
      const unit = (m[2] ?? '').toLowerCase();
      if (unit === 'k' || unit === 'thousand') n *= 1e3;
      else if (unit) n *= 1e6;
      out.push(Math.round(n));
    }
    return out;
  }

  // What a choice reads as: the answer, then its aliases (`choiceAliases`, in order). A yes/no
  // answer is Yes or No (Y, true / N, false: an option's value) and its aliases, nothing else.
  function candidates(step) {
    const v = step.value;
    const aliases = (step.choiceAliases ?? []).map(squash);
    if (step.kind === 'bool')
      return [...(v ? ['yes', 'y', 'true'] : ['no', 'n', 'false']), ...aliases];
    if (step.kind === 'state')
      return [squash(v), STATE_NAMES[String(v).toUpperCase()]].filter(Boolean);
    return [squash(v), ...aliases];
  }

  // Whole words only: an option begins with `c`'s words ("Box Truck (Straight)" with "box truck"),
  // or has them in a row; never part of a word ("no" does not begin "None" or "Not sure", "van"
  // is not in "Caravan"). Both texts squashed (words joined by one space).
  const beginsWith = (text, c) => text === c || text.startsWith(`${c} `);
  const hasWords = (text, c) => ` ${text} `.includes(` ${c} `);

  const businessNameKey = (text) => squash(String(text).replace(/\((?:US)?DOT[^)]*\)/gi, ''));

  // A company's name as `matchName` compares it: case, punctuation and spacing aside, without a
  // closing company suffix (Inc, LLC, Corp, Co, Ltd) or a note of its former name ("Motive
  // (formerly KeepTruckin)" is Motive; KeepTruckin alone is not). "E Z Logz" is "EZLogz",
  // "Omnitracs, LLC" is "Omnitracs".
  const COMPANY_SUFFIX = / (?:inc|incorporated|llc|l l c|corp|corporation|co|company|ltd|limited)$/;
  function companyKey(text) {
    let s = squash(String(text ?? '').replace(/\(\s*formerly\b[^)]*\)/gi, ' '));
    while (COMPANY_SUFFIX.test(s)) s = s.replace(COMPANY_SUFFIX, '');
    return s.replace(/ /g, '');
  }

  // Registered business names that read the same once normalised count once (the lookup can
  // list one name twice).
  function uniqueBusinessNames(options) {
    const seen = new Set();
    return options.filter((o) => {
      const k = businessNameKey(o.text);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  // A list's stand-in for what is picked: GEICO starts every coverage list with an
  // <option value="" hidden> repeating the current choice ("Not Included"). Picking it picks nothing.
  const standIn = (o) =>
    o.el?.tagName === 'OPTION' && (!!o.el.hidden || !!o.el.disabled || o.value === '');

  // A list's choices: options that read the same are the same choice (pages sometimes list one
  // twice), and the real one of them is the choice, never a stand-in reading like it. Placeholders
  // are no choice.
  function usableOptions(options) {
    const seenText = new Set();
    const real = new Set(options.filter((o) => !standIn(o)).map((o) => squash(o.text)));
    return options.filter((o) => {
      const k = squash(o.text);
      if (!k || isPlaceholderOption(o.text) || seenText.has(k) || (standIn(o) && real.has(k)))
        return false;
      seenText.add(k);
      return true;
    });
  }

  // Whether a list offers a limit: a choice with an amount ("$2,500", "$10,000/No deductible"),
  // never a placeholder, a stand-in, "Not Included" or "I decline". No list offers none.
  const offersLimit = (list) =>
    !!list && usableOptions(optionsOf(list)).some((o) => moneyTokens(o.text).length > 0);

  // A step's `onlyIf` condition that holds first, its list read from its own field or, with a
  // `path`, from that question's among `pairs` (a question off the page offers none); none holding: null.
  const holdingCondition = (step, control, pairs) =>
    step.onlyIf?.find(
      (x) =>
        offersLimit(x.path ? pairs.find((p) => p.step.path === x.path)?.control : control) ===
        x.limit,
    ) ?? null;

  // Which option is the answer, and how it was matched (`how`): `exact` (the answer or an alias,
  // as an option's text or value), `start` (a `matchStart` rule's option beginning with it),
  // `amount`, `band`, one of the kinds that pick by rule (`pick-not`, `selected-option`,
  // `first-option`), or a fallback the engine isn't sure of: `prefix` (the one option beginning
  // with the answer's words) or `contains` (the one having them). A fallback is still the answer
  // written, and a check item for the agent (the maintainer, 2026-11-07). None: null.
  function matchHow(options, step) {
    const got = (option, how) => (option ? { option, how } : null);
    const usable = usableOptions(options);
    // "Any option except …" (e.g. the registered USDOT address instead of "Enter a different
    // address"), preferring one that matches `prefer` when there are several.
    if (step.kind === 'pick-not') {
      const allowed = usable.filter((o) => !ruleRegex(step.value.not).test(o.text));
      if (step.registeredName && step.businessNames?.length) {
        // One registered name listed twice ("ACME LLC", "Acme, LLC") is still one match.
        const matches = uniqueBusinessNames(
          allowed.filter((o) =>
            step.businessNames.some((name) => businessNameKey(o.text) === businessNameKey(name)),
          ),
        );
        return matches.length === 1 ? got(matches[0], 'pick-not') : null;
      }
      return got(
        (step.value.prefer && allowed.find((o) => ruleRegex(step.value.prefer).test(o.text))) ||
          allowed[0] ||
          (step.value.fallback &&
            usable.find((o) => ruleRegex(step.value.fallback).test(o.text))) ||
          null,
        'pick-not',
      );
    }
    if (step.kind === 'selected-option')
      return got(
        usable.find((o) => /^selected\b/i.test(o.text)),
        'selected-option',
      );
    // Always the page's first choice (e.g. the first offered home address).
    // Unless that first choice is no answer (`firstNot`): then none, and the question is the agent's.
    if (step.kind === 'first-option')
      return step.firstNot && usable[0] && ruleRegex(step.firstNot).test(usable[0].text)
        ? null
        : got(usable[0], 'first-option');
    const cands = candidates(step);
    if (step.matchExact) {
      for (const candidate of cands.filter(Boolean)) {
        // Equal labels can represent distinct business codes. Check before label deduplication.
        const hits = options.filter((o) => !standIn(o) && !isPlaceholderOption(o.text) && squash(o.text) === candidate);
        if (hits.length) return hits.length === 1 ? got(hits[0], 'exact') : null;
      }
      return null;
    }
    // `matchName`: only the one option naming the same company (`companyKey`), never a near one or
    // a fallback ("Garmin" is not "Garmin International"; Progressive's ELD vendors, W48-10).
    if (step.matchName) {
      const key = companyKey(step.value);
      const hits = key ? usable.filter((o) => companyKey(o.text) === key) : [];
      return hits.length === 1 ? got(hits[0], 'exact') : null;
    }
    // `matchStart`: the answer, else each alias in turn, as an option reading so or beginning so
    // (Progressive's business type lists: "General Freight Trucking Haul general goods…"); never one
    // only mentioning it further on ("Auto Hauler (For Hire Trucking)" is not For Hire Trucking).
    if (step.matchStart) {
      for (const c of cands.filter(Boolean)) {
        const exact = usable.find((o) => squash(o.text) === c || squash(o.value) === c);
        const starts = usable.filter((o) => squash(o.text).startsWith(c));
        if (exact) return got(exact, 'exact');
        if (starts.length === 1) return got(starts[0], 'start');
        // Several begin with it: the answer is listed, but which one is the agent's; never the
        // next alias in its place (Claude review of PR #220).
        if (starts.length > 1) return null;
      }
      return null;
    }
    for (const c of cands) {
      const hit = usable.find((o) => squash(o.text) === c || squash(o.value) === c);
      if (hit) return got(hit, 'exact');
    }
    // A yes/no answer is only ever Yes or No (or an alias): never an option beginning with the
    // word ("No" is not "None", "Not sure" or "Not applicable").
    if (step.kind === 'bool') return null;
    // Dollar amounts: "$1M CSL" matches "$1 million CSL"; "$100000/$1000" matches
    // "$100k with a $1,000 Deductible".
    if (step.kind !== 'state') {
      const want = typeof step.value === 'number' ? [step.value] : moneyTokens(step.value);
      if (want.length) {
        const hits = usable.filter((o) => {
          const t = moneyTokens(o.text);
          return t.length === want.length && t.every((n, i) => n === want[i]);
        });
        if (hits.length === 1) return got(hits[0], 'amount');
        if (hits.length > 1) {
          const csl = /csl|combined/.test(squash(step.value));
          return got(
            hits.find((o) => /csl|combined/.test(squash(o.text)) === csl),
            'amount',
          );
        }
      }
    }
    // Numeric bands: 350 matches "201-500"; 800 matches "500+" / "More than 500 miles";
    // otherwise the smallest single-number option that covers the value (150 -> "200 miles").
    const n =
      typeof step.value === 'number'
        ? step.value
        : /^\d+$/.test(String(step.value))
          ? Number(step.value)
          : null;
    if (n != null && step.kind === 'int') {
      for (const o of usable) {
        const t = o.text.replace(/,/g, '');
        const range = t.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/);
        if (range && n >= Number(range[1]) && n <= Number(range[2])) return got(o, 'band');
        const open = t.match(/(\d+)\s*\+|(?:over|more than|greater than)\s*(\d+)/i);
        if (open && n > Number(open[1] ?? open[2]) - (open[1] ? 1 : 0)) return got(o, 'band');
      }
      const single = usable
        .map((o) => ({ o, t: moneyTokens(o.text) }))
        .filter(
          ({ o, t }) =>
            t.length === 1 &&
            !/(\d+)\s*\+|over|more than|greater than|-|–|\bto\b/i.test(o.text) &&
            t[0] >= n,
        )
        .sort((a, b) => a.t[0] - b.t[0]);
      if (single.length) return got(single[0].o, 'band');
    }
    // A requested amount must match exactly; never turn $1,000 into $10,000 by substring.
    if (moneyTokens(step.value).length) return null;
    // Fallbacks, word-wise: the one option beginning with the answer's (or an alias's) words, else
    // the one having them.
    for (const c of cands.filter((x) => x.length >= 2)) {
      const starts = usable.filter((o) => beginsWith(squash(o.text), c));
      if (starts.length === 1) return got(starts[0], 'prefix');
    }
    for (const c of cands.filter((x) => x.length >= 3)) {
      const has = usable.filter((o) => hasWords(squash(o.text), c));
      if (has.length === 1) return got(has[0], 'contains');
    }
    return null;
  }

  const matchOption = (options, step) => matchHow(options, step)?.option ?? null;

  return {
    matchOption,
    matchHow,
    holdingCondition,
    moneyTokens,
    businessNameKey,
    uniqueBusinessNames,
  };
}
