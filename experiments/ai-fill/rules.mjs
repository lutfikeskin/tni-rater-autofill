import { RATERS } from '../../src/carriers.js';
import { buildPlan } from '../../src/plan.js';
import { createLocator } from '../../src/kit/locator.js';
import { optionsOf, safeMatches, shownControl, stepIs } from '../../src/kit/dom.js';
import { unitFormsOf } from '../../src/kit/units.js';
import { humanize, isPlaceholderOption, squash, STATE_NAMES } from '../../src/kit/text.js';

// Stop at option selection. No carrier adapter, DOM writes, action steps or page navigation.
export function planPage({
  carrier,
  page,
  record,
  active,
  questions,
  preview = false,
  concepts = [],
  scoped = [],
}) {
  const config = RATERS.find((c) => c.id === carrier);
  if (!config) throw new Error('Unknown carrier');
  const plan = buildPlan(record, config, active).filter((step) => step.kind !== 'action');
  const locator = createLocator({
    squash,
    humanize,
    STATE_NAMES,
    isPlaceholderOption,
    optionsOf,
    safeMatches,
    stepIs,
    shownControl,
    // A detached layout has no live elements or bound vehicles.
    unitFormsOf: preview ? () => [] : unitFormsOf,
    extraRowKeys: new Map(),
    currentPage: () => page,
    stepKey: () => page,
  });
  const controls = questions.map(({ label, ref, hint, kind, options, row }) => ({
    // The AmWINS label sits outside the radio table. Pagekit falls back to its input name.
    label,
    text: squash(hint || label),
    ref,
    hint,
    row,
    kind,
    options: options.map((text) => ({ text, value: text })),
  }));
  const pairs = locator.assign(controls, plan);
  return controls.map((control, index) => {
    let pair = pairs.find((p) => p.control === control);
    const concept = preview && concepts[index];
    // A comparison must honor Luna's own classification, including an abstention.
    if (concept) {
      pair = undefined;
      const choices = plan.filter(
        (s) =>
          'concept' in s &&
          s.concept === concept &&
          !s.ruleError &&
          !s.manualOnly &&
          !s.ignore &&
          !s.verifyOnly &&
          !s.whenShown &&
          !s.unlessShown &&
          !s.onlyIf &&
          !s.witness &&
          !s.scope &&
          !s.notPages?.includes(page) &&
          (s.pages?.includes(page) ||
            (s.steps?.length && stepIs(s.steps, page)) ||
            scoped.some((r) => r.concept === s.concept && r.name === s.name && r.label === s.re)) &&
          (!s.control || s.control === control.kind) &&
          (control.kind === 'text'
            ? s.kind === 'text'
            : s.kind === 'bool' || (s.kind === 'choice' && control.kind !== 'checkbox')),
      );
      if (
        choices.length === 1 &&
        !pairs.some((p) => p.control !== control && p.step.id === choices[0].id)
      )
        pair = { step: choices[0], how: 'Concept', reworded: false };
    }
    if (preview && pair?.step.ruleError) return { error: 'Local rule failed. Check with the agent.' };
    if (!pair || pair.step.ruleError) return { error: 'Rule or field match unavailable' };
    const { step, how, reworded } = pair;
    const info = {
      concept: step.concept,
      source: step.source,
      path: step.path,
      manualOnly: !!step.manualOnly,
      matchedBy: how,
      rule: step.tni,
      status: step.resolution.status,
    };
    if (preview) {
      info.restricted = !!(
        step.ignore ||
        step.verifyOnly ||
        step.manualOnly ||
        step.witness ||
        step.activeVehicle != null ||
        reworded ||
        step.onlyIf ||
        step.whenOffered ||
        step.whenShown ||
        step.unlessShown ||
        step.scope ||
        step.resolution.status === 'agent'
      );
      info.reason = step.warn || step.resolution.explanation || step.note || null;
      info.review = !!(
        concept ||
        reworded ||
        step.reviewRequired ||
        step.warn ||
        ['review', 'confirm'].includes(info.status)
      );
      if (
        step.ignore ||
        step.verifyOnly ||
        step.manualOnly ||
        step.witness ||
        step.activeVehicle != null
      )
        return {
          ...info,
          choice: null,
          reason: info.reason || 'Agent or vehicle identity check required',
        };
      if (reworded)
        return { ...info, choice: null, reason: 'Question wording changed. Verify the field meaning.' };
    }
    if (['agent', 'open'].includes(info.status)) return { ...info, choice: null };
    if (info.status === 'kept' || step.onlyIf || step.whenOffered)
      return { ...info, error: 'This field requires page state' };
    if (preview && control.kind === 'text') {
      const value = step.value;
      return { ...info, choice: ['string', 'number'].includes(typeof value) ? String(value) : null };
    }
    if (preview && control.kind === 'checkbox')
      return {
        ...info,
        choice: typeof step.value === 'boolean' ? (step.value ? 'Checked' : 'Unchecked') : null,
      };
    const pick = locator.matchHow(control.options, step);
    if (!pick) return { ...info, choice: null, status: 'No matching option' };
    return {
      ...info,
      choice: pick.option.text,
      optionMatch: pick.how,
      review:
        info.review ||
        reworded ||
        ['prefix', 'contains'].includes(pick.how) ||
        ['review', 'confirm'].includes(info.status),
    };
  });
}
