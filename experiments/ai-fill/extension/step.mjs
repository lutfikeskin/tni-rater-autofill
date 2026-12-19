import { RATERS } from '../../../src/carriers.js';
import { squash } from '../../../src/kit/text.js';

export function pageFor(snapshot) {
  const { carrier, frames } = snapshot;
  const config = RATERS.find((c) => c.id === carrier);
  const multi = !!config.layoutSteps;
  const known = config.layoutSteps ?? config.quoteSteps.flatMap((s) => s.pages);
  const observed = [snapshot, ...frames].flatMap((f) => (multi ? f.step : f.page).split(' / '));
  const matches = known.filter((name) => observed.some((s) => squash(s) === squash(name)));
  if (matches.length !== 1)
    return { page: 'Unconfirmed step', stop: 'The quote step is missing or ambiguous.' };
  const [page] = matches;
  const stopped =
    config.agentPages?.[page] ||
    config.stopSteps?.[page] ||
    ['DeclinationNotice', 'PrintEmailFaxConfirm', 'ChangePaymentPlan'].includes(page);
  return { page, stop: stopped ? 'TNI reserves this step for the agent.' : null };
}
