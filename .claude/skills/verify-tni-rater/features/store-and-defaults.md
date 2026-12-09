# Store ZIP and agent defaults

There are two variants of the packaged AmWINS run.

The first is the store ZIP, which is what agents install. It has no development key and so gets a different extension ID. It hides the developer-only parts.

The second is the agent's own defaults. Here the quote asks whose defaults it fills with, and nothing fills until the agent answers.

## Sub-features

- `store-build`: the store ZIP hides Your defaults (while `RELEASED_TO_AGENTS` is false), the developer recording card and Settings' Advanced section. Every usage event it sends is stamped channel `store`.
- `store-host`: the store build opens the mock under AmWINS' own host, which the replay server answers. So the build fills the mock as AmWINS by its real host pattern, with no localhost permission.
- `defaults-mine`: with the agent's profile active, the quote asks and holds. **Yes, mine** fills the agent's UM $300K and comprehensive $500, marked as theirs, and logs them in `agent_settings`.
- `defaults-tni`: **Use TNI's** fills TNI's $100K and $1,000, marked as TNI's standards, and logs no defaults.
- `defaults-advanced`: as `mine`, plus AmWINS' own UM of $500K from the profile's carrier section, over the basic $300K.

## How to get to it (user POV)

- **Store build.** The agent installs the Chrome Web Store build; Settings shows no Advanced section.
- **Defaults.** In the unpacked build: Settings → Your defaults, add initials and amounts. A new quote then asks "whose defaults?" before its first fill.

## Driving it with the panel lane

Preconditions:
- `doctor.mjs panel` reports `READY panel`.
- `<version>` is `manifest.json`'s version.

Steps:
- **Store ZIP.** Extract the ZIP, then run the panel test on it:
  ```bash
  unzip -q dist/tni-rater-autofill-<version>.zip -d <evidence-dir>/store-package
  E2E_EXT_DIR=<evidence-dir>/store-package E2E_CHANNEL=store npm run e2e:extension -- <evidence-dir>/store
  ```
- **Defaults.** Run `E2E_DEFAULTS=<mine|tni|advanced> npm run e2e:extension -- <evidence-dir>/defaults-<value>`. It always uses the unpacked build.
- **Proof.** Exit 0 and a last line starting `OK:`.
  - For defaults, the line opens with `the quote asked whose defaults it takes and held filling`, and stdout has `Defaults asked:` and `Defaults:` lines.
  - For the store ZIP, there is no `CHANNEL:` complaint.
  - Each run takes 0.5–2 minutes. CI runs the plain run, `advanced` and the store ZIP.

## Gotchas

- `E2E_DEFAULTS` together with `E2E_CHANNEL=store` throws: the store build hides agents' defaults.
- A store ZIP from an older package proves the old code. Re-extract it after every `npm run package`.
- The amounts here are the test profile's, not a TNI decision. TNI's own standards are recorded in `src/ai/rulebook/` (`kind: 'standard'`); their amounts are set in `src/standards.js`.
