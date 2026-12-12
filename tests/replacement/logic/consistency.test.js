// Replaces test/consistency.test.mjs tests at lines 183: the panel's own ai_decision event, built and
// logged by the running panel, instead of the text of the function that builds it (what the server
// accepts: consistency-server.test.js).
import { afterEach, expect, test } from 'vitest';
import { progressive } from '../../../src/carriers/progressive.js';
import { closePanels, intakeOf, quotePanel } from './panel-helpers.js';
import { answeredBefore, choiceKit } from './ai-helpers.js';

afterEach(closePanels);

const LEGACY = ['probability', 'support', 'evidenceProbability', 'confidence'];
const legacyScores = () => Object.fromEntries(LEGACY.map((name) => [name, 0.87]));

// Earlier AI clients emitted decision scores; current builders omit them, but ingestion must
// retain valid historical evidence without expanding the fields accepted on other event types.
test('legacy AI evidence is accepted only on decisions and current clients do not emit it (part 2)', async () => {
  // A pick that carries every old score: the event the panel builds of it has none, and is still the pick's.
  const panel = await quotePanel({ carrier: progressive });
  panel.state.intake = intakeOf();
  const built = panel.assistant.aiDecisionEvent(
    { label: 'Choice', controlKind: 'radio', choice: 'No', basis: 'rule', ...legacyScores() },
    { carrier: progressive, page: 'AddVehicle', tabId: 7 },
    'approved',
  );
  expect(built).toMatchObject({
    type: 'ai_decision',
    carrier: 'progressive',
    page: 'AddVehicle',
    label: 'Choice',
    choice: 'No',
    decision: 'approved',
    basis: 'rule',
  });
  for (const legacy of LEGACY)
    expect(Object.keys(built), `current decisions omit ${legacy}`).not.toContain(legacy);

  // And as it is logged when the AI puts such a pick in on the page.
  const { kit } = choiceKit();
  Object.assign(panel.page.kit, kit);
  const { assist, pick } = await answeredBefore(panel, legacyScores());
  await assist();
  expect(pick).toMatchObject({ done: 'auto', ...legacyScores() });
  const logged = panel.logged.filter((e) => e.type === 'ai_decision');
  expect(logged.map((e) => [e.decision, e.choice])).toEqual([['auto', 'No']]);
  for (const legacy of LEGACY)
    expect(logged[0], `current decisions omit ${legacy}`).not.toHaveProperty(legacy);
});
