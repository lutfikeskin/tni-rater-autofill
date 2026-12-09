# Panel preview

The side panel runs from source on Vite's dev server, beside a practice carrier page, with `chrome.*` answered by a stand-in (`preview/preview.js`). It is the quick way to see a panel change, and it proves nothing about the packaged extension or a carrier.

## Sub-features

- `preview-carrier`: a carrier picker (AmWINS, GEICO, Progressive) loads that carrier's practice page beside the panel. `?carrier=` sets it.
- `preview-intake`: **Load sample intake** loads the sample PDF into the panel. **Start over** clears it.
- `preview-width`: the panel width box, also `?width=`, shows a narrow or a wide panel.
- `preview-offline`: uploads start off, and the panel's `fetch` to other origins is refused. Other request APIs and the carrier page aren't guarded.

## How to get to it (user POV)

Agents never see it. It is the developer's view of the panel while changing it.

## Driving it with the preview

Preconditions:
- `doctor.mjs preview` reports `READY preview`.

Steps:
- **Start.** Run `node node_modules/vite/bin/vite.js` in the background and keep its PID (`npm run preview` wraps it, and killing the wrapper can leave Vite on 5180), or start `panel-preview` from `.claude/launch.json`. It is ready when `http://127.0.0.1:5180/preview/` answers with the title "Panel preview".
- **Look.** Open `http://127.0.0.1:5180/preview/?width=400&carrier=amwins` in the app's preview pane or Playwright Chromium. The panel is the iframe whose `src` contains `sidepanel/sidepanel.html`, and the carrier page is the other one.
- **Evidence.** A screenshot or the iframe's text, recorded as "preview (look only)".
- **Stop.** Stop the PID you started.

## Gotchas

- **Never a proof.** It isn't a proof of a fill, the package, or the store build; use the panel lane for those.
- **Saves show at once.** Vite's dev server serves the source, so a change shows on reload without `npm run package`.
- **Not every behaviour is real.** The stand-in for `chrome.*` answers what the panel asks, but not everything the browser does: windows, the side panel's own lifecycle, the service worker.
