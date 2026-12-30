# Keyboard and focus

The keyboard works over what covers the panel: the PDF sheet, the quote summary, client details, the file popover and Settings.
- Escape closes the topmost one open.
- Tab and Shift+Tab stay inside a sheet and wrap at its ends.
- Focus goes back to the button that opened it.

Settings covers the view but isn't modal, so Tab leaves it as usual.

## Sub-features

- `keys-escape`: Escape closes the topmost layer and only that one. The native problem dialog handles Escape first, followed by the PDF sheet, the quote summary, client details, the file popover, then Settings.
- `keys-trap`: inside an open sheet, Tab and Shift+Tab wrap at its ends and skip disabled buttons.
- `keys-return`: closing a layer, however it closes, puts focus back on the control that opened it (for example `#settings-btn`).
- `keys-settings`: Settings isn't modal, and the header stays usable beside it.

## How to get to it (user POV)

- Open Settings with the gear, or client details with **Client details**, or the quote summary from the finished dock.
- Choose the **Clear** trash icon beside **New quote** in the header after PDF. Cancel gets focus. Tab and Shift+Tab wrap inside the question. Shrink the panel from 400 to 320px and check that the whole question stays visible with its arrow pointing to **Clear**. Escape returns focus to **Clear**. Confirming Clear instead moves focus to **Choose a PDF** or the start screen heading when the icons disappear. Confirm **New quote** with Tab and Enter. Focus returns to **New quote**. Arrow keys, Home and End move between enabled file actions.
- In Client details or Quote summary, use the section names directly. Arrow keys, Home and End move between them. Enter moves focus to the selected section.
- From Settings, open **Report a problem**. Tab through its controls and press Escape. Settings should still be open and focus should return to the report button.

## Driving it with the preview and the panel tests

Preconditions:
- **Unit tests.** Nothing.
- **Live drive.** `doctor.mjs preview` reports `READY preview`, and `npm run preview` is running (or the `panel-preview` entry in `.claude/launch.json`).

Steps:
- **Unit tests.** `npx vitest run test/panel/overlay-keys.test.jsx`. It must exit 0 with every test passing.
- **Live drive.**
  - Open `http://127.0.0.1:5180/preview/` in a browser you drive: the app's preview pane, or Playwright Chromium, never the human's Chrome.
  - The panel is the iframe whose `src` contains `sidepanel/sidepanel.html`.
  - Focus `#settings-btn`, activate it, press Escape with the real keyboard, then read the iframe's `document.activeElement.id`.
- **Proof.**
  - The tests pass.
  - After Escape, `#settings` is hidden and `document.activeElement.id` is `settings-btn`. The id is the evidence, not a screenshot.
  - Record it as "preview (keyboard)": the packaged panel bundles the same modules (`sidepanel/panel/overlay-keys.js`), but the preview doesn't prove the build.

## Gotchas

- **Use real keys.** Escape sent with `dispatchEvent` from a script tests nothing; press it with the driver's keyboard.
- **Focus the panel's frame first.** The preview page holds two iframes. If focus sits in the carrier page, Escape goes there.
- **Sheets need an intake.** Use the preview’s **Load sample intake** for PDF and file actions. Test the summary at the AmWINS declaration in the packaged panel.
