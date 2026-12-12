// Describe retained work and update the message under the client's name.
import { state } from '../core/state.js';

// What the agent did on this intake, for the file menu's question and the same-file note:
// "corrected 2 answers and checked 3 items", '' for nothing.
function workSaid(edits, checks) {
  return [edits ? `corrected ${edits} answer${edits === 1 ? '' : 's'}` : null,
    checks ? `checked ${checks} item${checks === 1 ? '' : 's'}` : null].filter(Boolean).join(' and ');
}

// A line under the client's name about the file just loaded (null hides it): client-view.jsx.
function clientNote(text) {
  state.clientNote = text ?? null;
}

export { clientNote, workSaid };
