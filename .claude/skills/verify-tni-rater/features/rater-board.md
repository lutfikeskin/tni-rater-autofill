# Rater board and experimental tiled workspace

While an intake is loaded, the side panel shows **This client's raters** (`#rater-board`) with one row per carrier of the intake's product, each tab's current step and waiting counts, and **Open all raters** (`#open-all-raters`). In unpacked/dev builds, an off-by-default experimental toggle under **Settings → Advanced** (`#tiled-workspace-on`) turns on side-by-side tiled Chrome windows, round-robin advancing across claimed tabs, and a unified question inbox (`#workspace-inbox`).

## Sub-features

- `board-rows`: lists each rater of the intake's product with only this client's claimed tabs (by `quote-owner.js`) and held portal tabs; clicking a row (`.board-go`) brings that tab forward.
- `board-open-all`: **Open all raters** opens missing raters' portal home pages behind the active tab, held by `portalTabs` so nothing clicks, signs in, or starts a quote by itself; disabled once every rater has a tab.
- `tiled-flag`: **Settings → Advanced → Multi-rater workspace (tiled windows)** (`#tiled-workspace-on`) is off by default and never shown in agents' Chrome Web Store builds (`TILED_RELEASED_TO_AGENTS = false`).
- `tiled-layout`: with the experimental toggle on, **Open & tile** / **Tile windows** arranges rater tabs into side-by-side visible Chrome windows beside a left-docked popup panel, keeping newly opened portals held by `portalTabs`.
- `tiled-parallel`: **Fill all** (`#workspace-fill-all`) and **Auto-run on** (`#workspace-autorun`) run per-tab guarded fills (`parallel-runner.js`, `state.fillingTabs`, `state.watchingTabs`) concurrently across all ready carrier quote windows without waiting for one carrier to finish before starting another. Each active row shows its live phase (e.g. `Reading the page`, `Waiting for the premium`, `Waiting for next step…`, `Retrying Continue…`) and its own **Stop** button (which pauses only that tab and reveals **Paused** + **Resume**); **Stop all** (`#workspace-stop-all`) halts all active fills/watchers and turns Auto-run off; the bottom Dock stays synced with `state.fillingTabs[frontTabId]` so `#fill-stop` stops the front parallel tab too.
- `tiled-inbox`: **Questions across raters** (`#workspace-inbox`) collects current-page unsettled questions, **Looks right, continue** holds, and AI approvals across claimed tabs; pickable choices write through the guarded `agentAnswer` path and let the carrier continue without interrupting other filling tabs.

## How to get to it (user POV)

- Load an intake PDF in the side panel: **This client's raters** appears under the screen head and folds to a one-line summary.
- Click **Open all raters** to open missing carrier portals behind the current tab, then sign in and start each quote yourself.
- To try the experimental tiled workspace (unpacked build only): open **Settings → Advanced**, turn on **Multi-rater workspace (tiled windows)**, close Settings, then use **Open & tile**, **Auto-run on/paused** (`#workspace-autorun`), and **Questions across raters**.

## Driving it with the panel lane

Preconditions:
- `doctor.mjs panel` reports `READY panel` (fresh `npm run package`, and this checkout's replay listening on `127.0.0.1:8792`).
- The evidence folder exists.

Steps:
- **Unit checks.** `npx vitest run test/panel/rater-board.test.jsx test/panel/board-view.test.jsx test/panel/tiled-workspace.test.jsx` proves board rows, portal holds, tile geometry, round-robin scheduling, unified inbox collection, and store-channel gating.
- **Standard board drive.** `node reviews/verify-tni-rater/board-drive.mjs <evidence-dir>` proves the default board and **Open all raters** with `Fill each page as it opens` on (opened portal stubs stay untouched: `clicked: 0`, `value: ""`).
- **Experimental tiled drive.** `node reviews/verify-tni-rater/tiled-workspace-drive.mjs <evidence-dir>` turns on `#tiled-workspace-on` in Settings → Advanced, claims the local AmWINS and GEICO mocks, answers AmWINS's cleared `Marital Status` directly from `#workspace-inbox` while focused on GEICO, verifies AmWINS advances cleanly to `Underwriting` with declaration and Submit untouched, and clicks **Open & tile** to verify multi-window layout, popped-out panel handoff, portal hold intact, 0 off-machine requests, and 0 errors.

## Gotchas

- **Quiet board invariant (`#384`).** `#rater-board` and `#workspace-inbox` must contain no `aria-live`, `role="status"`, or `role="alert"` regions.
- **No auto-login or auto-start.** Neither **Open all raters** nor **Open & tile** ever clicks, signs in, or starts a quote; portal tabs stay held across panel reloads and pop-out (`storage.session`).
- **Store build exclusion.** `#tiled-workspace-on` must stay absent in store builds while `TILED_RELEASED_TO_AGENTS` is `false`.
- **Single-tab preview limit.** `npm run preview` shims only one tab, so multi-tab switching, **Open all raters**, and tiled windows must be verified in the panel lane (packaged extension in Chromium), never the preview.
