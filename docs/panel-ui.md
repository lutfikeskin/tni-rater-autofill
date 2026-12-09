# Panel UI

The rules every side-panel view follows (`sidepanel/panel/*-view.jsx`, `sidepanel/sidepanel.html`, `sidepanel/sidepanel.css`) so that an agent using a keyboard or a screen reader gets what a mouse user gets. The markup and styles are the source for what is drawn where; how views are tested is in [Testing](testing.md). Several rules follow [vercel-labs/ui](https://github.com/vercel-labs/ui) (keyboard, focus and ARIA behaviors); the panel doesn't ship that library.

## Saying what changed

A screen reader reads a live region (`role="status"`, `aria-live`) when its words change, but often not when the region is shown or put on the page at the moment its words go in. So the panel has one live region, `#announce` in `sidepanel.html` (polite, visually hidden, never `hidden`), and what it says goes there:

- Plain code calls `announce(text)` from [announce.js](../sidepanel/panel/announce.js). It empties the region and fills it a moment later, so the same words said again are read again, and words said together are read in order, each once.
- A note in a React view that shows and hides (`hidden={!text}`) has no live role of its own; it calls `useAnnounce(text, ref)`, which says new words unless the note is inside a hidden part of the panel.
- A line always on the page that only changes its words may keep `aria-live`.
- A card that must interrupt (a fill that stopped, a PDF that can't be read) keeps `role="alert"`.

Don't add `role="status"` to an element that is drawn hidden or mounted with its words; use `useAnnounce`. The issue cards of `cards-view.jsx` and `notes-view.jsx` still take `role="status"` as they are put on the page; moving them to `announce` is a change of its own.

## Over the panel

The PDF sheet, the quote summary and client details (modal sheets), the file popover (`#file-confirm`), and Settings (not modal: it covers the view but leaves the header in use) cover part of the panel. The keyboard over them is one function, `overlayKey` in [overlay-keys.js](../sidepanel/panel/overlay-keys.js), which `sidepanel.js` calls on every keydown with the layers in order:

- Escape closes only the topmost open layer, through the panel's own close, which gives focus back to the button that opened it.
- Tab and Shift+Tab stay inside an open sheet, wrapping at its ends. Tab leaves Settings as it would anywhere.
- Opening a sheet moves focus into it. Opening Settings leaves focus on its button (`aria-expanded="true"`); the next Tab goes in.
- Settings closed with focus inside it gives focus back to `#settings-btn`, however it closed, a new intake loaded while it was open included.

A new layer goes into that list in `sidepanel.js` at its place in the order, with its own close that gives focus back.

## Names

Every control a keyboard or screen-reader user can reach has an accessible name: its text, its `<label>`, or `aria-label` on an icon-only button. A name says what the control does where it sits, and two controls side by side don't share one: Change file and New quote with this intake, not two "Intake" buttons.

## Lists

A list whose items can change while on screen is keyed by what each item is, never by its place: a card's buttons by their label, a report's rows by their record, the live list by its field. Keyed by place, an item that goes away hands its node, with the agent's focus or an open fold, to the item after it. A list drawn once and never changed may use its place.

## Motion

With reduced motion on, nothing slides, spins or fades: one rule at the end of `sidepanel.css` turns off every animation and transition, and the fill's bar and spinner become a steady bar and a still "…" so they don't read as stuck. Every `scrollIntoView` takes its `behavior` from `scrollBehavior()` (`coordinator.js`), never a fixed `smooth`.

## Checked against their pattern

A control the panel builds itself (a switch, checkbox, disclosure, tablist, toolbar, or alertdialog) is held to its WAI-ARIA pattern in `test/panel/aria-patterns.test.jsx` with `checkPattern` from `@ui-sdk/core/testing` (a pinned development dependency nothing in the extension imports). A new control of these kinds gets its `checkPattern` there, with its button's act given as the panel does it. A button that only opens something (a second press asks again) isn't a disclosure. A sheet's Tab and Escape are the panel's ([Over the panel](#over-the-panel)), so a view alone can't pass the dialog pattern.

## Tooltips

A `title` shows only to a mouse user resting on the control; keyboard and touch users never see it. So what an agent needs in order to decide goes in visible text: a switch's or checkbox's meaning under its name, a fold's purpose as its first line, a keyboard shortcut as a line under its button, what `Mark done` leaves untouched under it. The control points at that line with `aria-describedby`, so a screen reader says it with the control.

A `title` may stay where it repeats the control's name for a mouse user or adds a hint to a control whose name and visible text already say what it does. A control's name never rests on its `title` alone: an icon button has its `aria-label` in every state.
