import {
  secs,
  quote,
  codePath,
  loadLine,
  fieldName,
  many,
  notTakenSaid,
  endedSaid,
  slackSaid,
} from './format.mjs';
import { failed, isAnswer, isPress, isWait } from './events.mjs';
import { FILL_HOW, lunaLine } from './outcomes.mjs';

// Whose the kit's answer was (REC-14): a fill's (none said), an AI answer's or the agent's pick from
// a row (the kit's `source`, from answer()'s `by`).
const BY = { ai: "the AI's answer went into", agent: 'your pick from the panel went into' };
// One that didn't take: tried, as it may not have been written at all.
const TRIED = {
  ai: "the panel tried to put the AI's answer into",
  agent: 'the panel tried to put your pick from the panel into',
};

// Where an answer is down the page; none for a box drawn with no size (a page's hidden status box,
// Progressive's Current Page Errored), which is never above or below a question.
const docY = (e) =>
  e.field?.rect?.w === 0 && e.field.rect.h === 0 ? null : (e.field?.rect?.docY ?? null);

// Whether the person did it, as the recorder decides: a click or a key as the browser says (a
// script's isn't trusted); a change only when trusted and within 2 s of their own gesture on that
// control (`gestureMs`), since a script's click on a radio or a box fires trusted input and change
// events too (live recording, 2026-10-23: every radio the fill picked read as the agent's).
const GESTURE_MS = 2000;
const yours = (e) =>
  e.kind === 'click' || e.kind === 'pointer' || e.kind === 'key'
    ? e.trusted !== false
    : e.trusted !== false &&
      typeof e.gestureMs === 'number' &&
      e.gestureMs >= 0 &&
      e.gestureMs <= GESTURE_MS;
const whose = (e) => (e.filling ? ' (not you, during a fill)' : ' (the page)');

// What the panel was putting in while it was `filling` (the panel's `fillingKind`), as it began and
// ended. The end says it ended, not that it went in: a pick that found no field, or an AI answer
// whose page had changed, ends the same way.
const SPANS = {
  fill: ['a fill started', 'the fill ended'],
  pick: ["the panel began putting in the agent's pick from a row", 'the pick ended'],
  ai: ['the panel began putting in an AI answer', 'the AI answer ended'],
};

/** One step's actions as lines: [t, text, kind] with typing runs merged and repeats dropped. */
export function actions(events, waitNames) {
  const lines = [];
  let typing = null;
  let scrolling = null;
  // Typed by the person (their keys), or set by a script: "set X", whose it may be.
  const endTyping = () => {
    if (!typing) return;
    const span = typing.last - typing.first;
    const length = typing.len != null ? `length ${typing.len}` : '';
    lines.push({
      t: typing.first,
      answer: typing.y,
      text:
        typing.keys || typing.yours
          ? `typed into ${typing.name}: ${typing.keys} key${typing.keys === 1 ? '' : 's'}${length ? `, ${length}` : ''}${span > 0 ? ` over ${secs(span)}` : ''}${typing.filling ? ' [during a fill]' : ''}`
          : `set ${typing.name}${length ? ` (${length})` : ''}${whose(typing)}`,
    });
    typing = null;
  };
  const endScroll = () => {
    if (!scrolling) return;
    lines.push({ t: scrolling.t, text: `scrolled to ${scrolling.text}` });
    scrolling = null;
  };
  for (const e of events) {
    const key = e.field?.key ?? null;
    const isTyping =
      (e.kind === 'key' && e.printable) ||
      (e.kind === 'input' && e.len != null) ||
      (e.kind === 'key' && e.key === 'Backspace');
    if (isTyping && key) {
      endScroll();
      if (typing && typing.key !== key) endTyping();
      typing ??= {
        key,
        name: fieldName(e),
        first: e.t,
        keys: 0,
        len: null,
        y: docY(e),
        yours: false,
        filling: false,
      };
      typing.last = e.t;
      typing.filling ||= !!e.filling;
      if (e.kind === 'key') typing.keys++;
      if (e.kind === 'input') {
        typing.len = e.len;
        typing.yours ||= yours(e);
      }
      continue;
    }
    if (
      e.kind === 'focus' ||
      e.kind === 'blur' ||
      e.kind === 'pointer' ||
      e.kind === 'resize' ||
      (e.kind === 'change' && e.len != null)
    )
      continue;
    if (e.kind === 'scroll') {
      endTyping();
      scrolling = {
        t: e.t,
        text: e.el
          ? `${e.top} in <${e.el.tag}${e.el.id ? `#${e.el.id}` : ''}>`
          : `y=${e.y} of ${e.height ?? '?'}`,
      };
      continue;
    }
    endTyping();
    endScroll();
    // Yours during a fill says so; another's says whose it may be.
    const who = yours(e) ? (e.filling ? ' [yours, during a fill]' : '') : whose(e);
    if (e.kind === 'click')
      lines.push({
        t: e.t,
        text: `clicked ${e.button ? `the ${quote(e.button.text)} button` : e.field ? `on ${fieldName(e)}` : `a ${e.other?.tag ?? 'page'} element`}${who}`,
      });
    else if (e.kind === 'change' || e.kind === 'input') {
      const prev = lines.at(-1);
      // A choice fires input and change together: one line.
      if (prev?.key === key && prev.value === e.value && e.t - prev.t < 100) continue;
      lines.push({
        t: e.t,
        key,
        value: e.value,
        answer: docY(e),
        text: `${yours(e) ? 'picked' : 'set'} ${quote(e.value)} for ${fieldName(e)}${who}`,
      });
    } else if (e.kind === 'key')
      lines.push({
        t: e.t,
        text: `pressed ${e.key}${e.mods ? ` with ${e.mods.join('+')}` : ''}${e.field ? ` in ${fieldName(e)}` : ''}`,
      });
    // Once per tab: an older recording has one from each of its frames.
    else if (e.kind === 'visible' && (e.frame ?? 0) === 0)
      lines.push({ t: e.t, text: `the tab became ${e.state}` });
    else if (isAnswer(e)) {
      const timing = e.timing ?? null;
      // The wait after it, with how it ended and its slack when the recording has its event.
      const w = e.answerWait;
      const how = w ? ` (${[endedSaid(w), slackSaid(w)].filter(Boolean).join('; ')})` : '';
      const after = [
        timing?.settleMs ? `then waited ${secs(timing.settleMs)} for the page${how}` : '',
        timing?.ajax ? many(timing.ajax, 'request') : '',
        timing?.revealed ? `it drew ${timing.revealed}` : '',
        timing?.removed ? `took away ${timing.removed}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      lines.push({
        t: e.start ?? e.t,
        text: `${(e.ok === false ? TRIED : BY)[e.source] ?? 'the extension answered'} ${fieldName(e)} in ${secs(e.applyMs ?? 0)}${after ? `, ${after}` : ''}${e.ok === false ? ` (${notTakenSaid(e.code)})` : ''}`,
      });
    } else if (isWait(e) && e.why !== 'answer') {
      const slack = slackSaid(e);
      const unseen =
        e.slackTrace != null && e.slackTrace - e.slack >= 250
          ? ` (the wait saw the page change or busy ${secs(e.slackTrace - e.slack)} after the trace's last change: not slack)`
          : '';
      lines.push({
        t: e.start ?? e.t,
        text: `the extension waited ${secs(e.ms ?? 0)} ${waitNames[e.why] ?? 'for the page'} (quiet ${e.quietMs ?? '?'} ms${e.requests ? ' and its requests' : ''}): ${endedSaid(e)}${slack ? `; ${slack}` : ''}${unseen}`,
      });
    } else if (isPress(e))
      lines.push({ t: e.t, text: `the extension pressed the ${quote(e.button?.text)} button` });
    else if (e.kind === 'burst' && (e.drawnCount || e.removed)) {
      const names = (e.drawn ?? []).map((d) => quote(d.label || d.key || 'a question')).join(', ');
      const more = e.drawnCount > (e.drawn?.length ?? 0) ? ', …' : '';
      const drew = e.drawnCount
        ? `drew ${many(e.drawnCount, 'question')}${names ? ` (${names}${more})` : ''}`
        : '';
      const took = e.removed ? `took away ${many(e.removed, 'question')}` : '';
      lines.push({
        t: e.t,
        text: `the page ${[drew, took].filter(Boolean).join(' and ')}${e.sinceAction != null ? `, ${secs(e.sinceAction)} after the last action` : ''}`,
      });
    } else if (e.kind === 'fill') {
      // What went in (`what`): a fill, the agent's pick from a row, an AI answer (none said: a fill,
      // as recordings before it). Its end names its run and how it was asked (REC-01).
      const [began, ended] = SPANS[e.what] ?? SPANS.fill;
      const which = e.run
        ? `: run \`${e.run}\`${e.how ? `, ${FILL_HOW[e.how] ?? e.how}` : ''}`
        : '';
      lines.push({
        t: e.t,
        text: e.on ? began : `${ended}${e.ms != null ? ` (it ran ${secs(e.ms)})` : ''}${which}`,
      });
    }
    // The page as it was at a moment that mattered (REC-05): its layout file in the recording.
    else if (e.kind === 'moment')
      lines.push({
        t: e.t,
        text: e.layout
          ? `the page was saved as ${e.layout} (${e.why}${e.fields != null ? `, ${many(e.fields, 'question')}` : ''})`
          : `the page couldn't be saved (${e.why}: ${e.error ?? 'error'})`,
      });
    // A request the carrier's server refused or failed (HTTP 400 and up): its own error, not the fill's.
    else if (e.kind === 'request' && failed(e))
      lines.push({
        t: e.t,
        text: `the page's request to ${codePath(e.path)} failed: HTTP ${e.status} after ${secs(e.ms ?? 0)}`,
      });
    // A document's load, from its navigation start (REC-03): its server's answer, ready, loaded.
    else if (e.kind === 'load' && (e.frame ?? 0) === 0) lines.push({ t: e.t, text: loadLine(e) });
    else if (e.kind === 'note') lines.push({ t: e.t, text: `NOTE: ${e.text}` });
    else if (e.kind === 'luna') lines.push({ t: e.t, text: lunaLine(e) });
    else if (e.kind === 'gap')
      lines.push({ t: e.t, text: `GAP: ${e.dropped} event(s) lost while no panel took them` });
    // The panel following another tab than the recorded one (REC-04): the quote may go on there, unrecorded.
    else if (e.kind === 'panel')
      lines.push({
        t: e.t,
        text: e.closed
          ? 'THE RECORDED TAB WAS CLOSED: the recording ends here'
          : e.away
            ? 'THE PANEL MOVED TO ANOTHER TAB: what the quote does there is not in this recording'
            : 'the panel is back on the recorded tab',
      });
    else if (e.kind === 'page' && (e.frame ?? 0) !== 0)
      lines.push({ t: e.t, text: `a frame loaded ${quote(e.page)}` });
  }
  endTyping();
  endScroll();
  return lines.sort((a, b) => a.t - b.t);
}
