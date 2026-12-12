// A page request its server answered with an error (HTTP 400 and up; the trace's `status`).
export const failed = (e) => Number.isInteger(e.status) && e.status >= 400;

export const isAnswer = (e) => e.kind === 'kit' && e.what === 'answer';
export const isPress = (e) => e.kind === 'kit' && e.what === 'press';
export const isWait = (e) => e.kind === 'kit' && e.what === 'wait';
export const timedWait = (e) =>
  isWait(e) && typeof e.start === 'number' && typeof e.ms === 'number';

// An action the page may answer: anyone's click, key or change, or the fill's answer or press.
export const isAction = (e) =>
  ['click', 'key', 'change'].includes(e.kind) || isAnswer(e) || isPress(e);
