export const engines = { local: 'Existing engine', luna: 'Luna' };
export const verdicts = { correct: 'Correct', wrong: 'Wrong', unsure: 'Unsure' };
export const reasons = {
  mapping: 'Wrong intake field',
  meaning: 'Misunderstood question',
  rule: 'TNI rule applied incorrectly',
  option: 'Wrong option',
  ask: 'Should ask the agent',
  missed: 'Should have proposed an answer',
  reader: 'Question or options read incorrectly',
};
export const outcomes = {
  answer: 'Proposed',
  confirm: 'Confirm',
  ask: 'Ask agent',
  reader: 'Reader error',
};

export function resultStatus(result) {
  if (!result) return 'absent';
  if (result.outcome === 'reader' || result.vote?.reason === 'reader') return 'reader';
  return result.vote?.verdict ?? 'pending';
}

export function summarize(results) {
  const counts = {
    correct: 0,
    wrong: 0,
    unsure: 0,
    pending: 0,
    reader: 0,
    proposed: 0,
    ask: 0,
    total: 0,
  };
  for (const result of results) {
    if (!result) continue;
    counts.total++;
    const status = resultStatus(result);
    counts[status]++;
    if (status === 'reader') continue;
    if (result.outcome === 'ask') counts.ask++;
    else counts.proposed++;
  }
  const judged = counts.correct + counts.wrong;
  return {
    ...counts,
    judged,
    accuracy: judged ? Math.round((1000 * counts.correct) / judged) / 10 : null,
  };
}

export function exact(value, keys) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}

export function validVote(vote, menu) {
  if (vote === null) return true;
  if (
    !exact(vote, ['verdict', 'reason', 'correction']) ||
    typeof vote.verdict !== 'string' ||
    !Object.hasOwn(verdicts, vote.verdict)
  )
    return false;
  if (vote.verdict !== 'wrong') return vote.reason === null && vote.correction === null;
  if (typeof vote.reason !== 'string' || !Object.hasOwn(reasons, vote.reason)) return false;
  if (vote.reason === 'reader') return vote.correction === null;
  if (vote.reason === 'ask') return vote.correction === 'agent';
  return (
    vote.correction === null ||
    (typeof vote.correction === 'string' &&
      (vote.correction === 'agent' || Object.hasOwn(menu, vote.correction)))
  );
}

// Match wording and ordered choices exactly. Never index an answer, intake, URL or DOM identifier.
export function identity(carrier, page, question) {
  return JSON.stringify([carrier, page, question.kind, question.label, question.options]);
}

export function candidate(result) {
  if (!result) return null;
  const { vote, concept, outcome } = result;
  if (vote?.verdict === 'correct' && ['answer', 'confirm'].includes(outcome)) return concept;
  if (
    vote?.verdict === 'wrong' &&
    ['mapping', 'meaning', 'missed'].includes(vote.reason) &&
    vote.correction !== 'agent' &&
    (vote.correction !== concept || outcome === 'ask')
  )
    return vote.correction;
  return null;
}

export function outcomeOf(row) {
  return row.readerError ? 'reader' : row.choice == null ? 'ask' : row.review ? 'confirm' : 'answer';
}
