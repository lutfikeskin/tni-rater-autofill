// Build the searchable list of editable fields and control empty rows.
import { sectionsOf } from '../../../src/product-parts.js';
import { $ } from '../core/controls.js';
import { state } from '../core/state.js';
import { flushSync } from 'react-dom';
/** @import { fieldSaid } from './field.js' */

/**
 * @param {{
 *   fieldRow: (path: string, label: string, kind: string, flagged: boolean, shown?: boolean) => ReturnType<typeof fieldSaid> & { empty: boolean, edited: boolean },
 *   checkShown: typeof import('./client.js').checkShown,
 * }} actions
 */
export function clientDetails({ fieldRow, checkShown }) {
  function openFlags(prefix) {
    const { warnings, done } = state.intake;
    return warnings.filter((w, i) => checkShown(w) && !done.includes(i) && w.path && (w.path === prefix || w.path.startsWith(`${prefix}.`) || w.path.startsWith(`${prefix}[`)));
  }

  // All client details, one card per section (the drawer), every field editable. Said again after
  // an edit as data (state.details); details-view.jsx draws it, keeping the drawer's place and the
  // field in focus. Each section folds (state.detailsClosed), and fields the intake leaves blank are
  // hidden unless flagged or the agent's own (`agentEdited`, also one they emptied), behind "Show N
  // empty fields" (state.showEmpty): the sample intake has 96 fields, a third of them blank, and the
  // drawer was too long to scroll (the maintainer, 2026-10-23). A section says how many it hides.
  // `keep`: rows shown now that stay shown though blank (a derived value emptied by an edit: agentEdit).
  // Audit 2026-11-07, UX-07: the box at the top finds fields by their label or their section's, empty
  // ones too (state.detailsQuery); "Your corrections" lists only the fields the agent changed
  // (state.detailsEditedOnly). Either opens the sections it lists, folded or not.
  function renderSections({ keep = [] } = {}) {
    const { record } = state.intake;
    const shown = new Set((state.details?.sections ?? []).flatMap((s) => s.rows).filter((r) => r.path && !r.empty).map((r) => r.path));
    const query = (state.detailsQuery ?? '').trim().toLowerCase();
    const editedOnly = !!state.detailsEditedOnly;
    const filtering = !!query || editedOnly;
    const editedCount = (state.intake.agentEdited ?? []).length;
    let hidden = 0;
    const sections = [];
    for (const section of sectionsOf(record)) {
      const items = section.list ? record[section.list] ?? [] : [record[section.id]];
      if (section.list && !items.length) continue;
      const flags = openFlags(section.list ?? section.id);
      const rows = [];
      let empty = 0;
      let fields = 0;
      items.forEach((_, idx) => {
        if (section.list) rows.push({ item: `${section.item} ${idx + 1}` });
        for (const [tpl, label, kind = 'text'] of section.fields) {
          const path = tpl.replace('[]', `[${idx}]`);
          const flagged = flags.some((w) => w.path === path);
          const row = fieldRow(path, label, kind, flagged, keep.includes(path) && shown.has(path));
          fields++;
          if (row.empty && !flagged) empty++;
          rows.push(row);
        }
      });
      hidden += empty;
      const allEmpty = empty === fields;
      if (filtering) {
        // A row the filter keeps shows though the intake leaves it blank; an item's title stays with its rows.
        const titleHit = section.title.toLowerCase().includes(query);
        const kept = rows.filter((row) => !row.path || ((!editedOnly || row.edited) && (!query || titleHit || row.label.toLowerCase().includes(query))))
          .map((row) => (row.path ? { ...row, empty: false } : row))
          .filter((row, n, all) => row.path || (all[n + 1] && all[n + 1].path));
        if (kept.some((row) => row.path)) sections.push({ id: section.id, title: section.title, open: true, allEmpty: false, flags: flags.length, hiddenSaid: null, rows: kept });
        continue;
      }
      sections.push({ id: section.id, title: section.title, open: !state.detailsClosed.has(section.id), allEmpty, flags: flags.length,
        hiddenSaid: empty && !state.showEmpty ? (allEmpty ? 'not on form' : `${empty} empty`) : null, rows });
    }
    state.details = {
      sections,
      showEmpty: state.showEmpty,
      toggle: filtering || (!hidden && !state.showEmpty) ? null : state.showEmpty ? 'Hide empty fields' : `Show ${hidden} empty field${hidden === 1 ? '' : 's'}`,
      fold: (id, open) => { if (filtering) return; if (open) state.detailsClosed.delete(id); else state.detailsClosed.add(id); },
      query: state.detailsQuery ?? '',
      editedOnly,
      // Your corrections (n): shown once the agent has changed a field, and while it is on.
      edited: editedCount || editedOnly ? `Your corrections (${editedCount})` : null,
      nothing: filtering && !sections.length ? (editedOnly && !editedCount ? 'You haven\'t corrected any field.' : 'No field matches.') : null,
      search: (text) => { state.detailsQuery = text; flushSync(renderSections); },
      editedToggle: () => { state.detailsEditedOnly = !editedOnly; flushSync(renderSections); },
    };
  }

  // The drawer's empty fields shown or hidden again (the button in its head); focus stays on it.
  function showEmpty(on = !state.showEmpty) {
    state.showEmpty = on;
    flushSync(renderSections);
    $('details-empty').focus();
  }

  return { renderSections, showEmpty };
}
