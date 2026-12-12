# Review of the panel stylesheet reader

**Proposed only.** The [exact patch](panel-styles.patch) replaces ten file
reads across six files with calls to one test helper. It leaves every test
body otherwise unchanged. No test is retired. All original assertions still
inspect the raw text, including the regular expressions checking clipped
controls, contrast, size, layout and motion. The existing independent
behavior tests in tests/replacement/visual are untouched.

The new test helper uses the existing jsdom dependency to read stylesheet
links from the panel HTML in document order. It requires the original
sidepanel.css link, expands local imports in place, keeps repeated links
and rejects missing files, import cycles and paths outside the panel.
This reader targets the project's local CSS files and quoted imports.
A browser check remains important for cascade and media conditions.

## One-to-one mapping

Each case below keeps its file and title. The proposed line is the start
of the same case after the import changes. The two shared top-level
reads supply eight cases. The other eight reads occur inside the cases.

| Frozen case | Proposed line | Same test before and after |
|---|---:|---|
| [test/focus-rings.test.mjs:15](../test/focus-rings.test.mjs#L15) | 15 | every container that clips its overflow draws its controls' focus rings inside |
| [test/panel-contrast.test.mjs:28](../test/panel-contrast.test.mjs#L28) | 28 | muted text is 4.5:1 on every surface it sits on (WCAG 1.4.3) |
| [test/panel-contrast.test.mjs:36](../test/panel-contrast.test.mjs#L36) | 36 | amber to-check text (--amber) is 4.5:1 on every surface it sits on (WCAG 1.4.3) |
| [test/panel-contrast.test.mjs:42](../test/panel-contrast.test.mjs#L42) | 42 | blended folder-tab view canvases (--brand-soft, --amber-soft) meet 4.5:1 contrast and have no divider seam |
| [test/panel-contrast.test.mjs:56](../test/panel-contrast.test.mjs#L56) | 56 | an input’s edge and the switch’s off track are 3:1 on white and on what they sit on (WCAG 1.4.11) |
| [test/panel-contrast.test.mjs:72](../test/panel-contrast.test.mjs#L72) | 72 | no text in the panel is under 13px, beyond decorative glyphs |
| [test/panel-contrast.test.mjs:81](../test/panel-contrast.test.mjs#L81) | 81 | with reduced motion, a fill shows a steady full bar and a still spinner, not a bar frozen at a third |
| [test/panel-contrast.test.mjs:90](../test/panel-contrast.test.mjs#L90) | 90 | grid containers holding selects and need actions constrain columns to minmax(0, 1fr) so long <option> text never clips buttons |
| [test/pagekit.test.mjs:1030](../test/pagekit.test.mjs#L1030) | 1031 | the side panel key shows the page marks in the page kit colors |
| [test/sidepanel-safety.test.mjs:1724](../test/sidepanel-safety.test.mjs#L1724) | 1725 | the page menu lists the other pages filled on this tab, by name, and shows one read-only |
| [test/sidepanel-safety.test.mjs:3551](../test/sidepanel-safety.test.mjs#L3551) | 3552 | an alert intake check is red and first on the check screen, with its field and Looks right |
| [test/sidepanel-safety.test.mjs:4711](../test/sidepanel-safety.test.mjs#L4711) | 4712 | nothing scrolls the panel's body: it is clipped, and the dock shrinks before the header goes |
| [test/sidepanel-safety.test.mjs:4941](../test/sidepanel-safety.test.mjs#L4941) | 4942 | client details hide the fields the intake leaves blank unless flagged, fold by section, and a jump brings a hidden field out |
| [test/sidepanel-safety.test.mjs:5709](../test/sidepanel-safety.test.mjs#L5709) | 5710 | the header carrier logo has its own class, sized by one rule without padding |
| [test/panel/feed-view.test.jsx:228](../test/panel/feed-view.test.jsx#L228) | 228 | unified sheet CSS avoids nested :has(), retires data-focus="need" and #review, and keeps #feed-root display:contents |
| [test/panel/screen-view.test.jsx:101](../test/panel/screen-view.test.jsx#L101) | 102 | screen-head, dock sr-only/aria-hidden text, filling count from fillingFor, and review/ai feed-title work together |

## Evidence

Applied only in independent temporary clones of the original production
tree at 0f826521 and the current tree at bd662fce. Their zero-context
patches were identical. The helper returned exactly the original file
text in both trees. The sixteen named checks above all passed on each.

| Focused verification in the temporary copies | 0f826521 | bd662fce |
|---|---:|---:|
| Node focus-rings, panel-contrast, pagekit and sidepanel-safety | 603/603 | 603/603 |
| Vitest feed-view, screen-view and both replacement visual suites for focus and contrast | 24/24 | 24/24 |
| Typecheck and lint | Pass | Pass |

The two runs had the same 627 runtime titles. Both ran with zero skips,
failures or pending cases. These are focused proposal runs, separate
from the per-commit verification of the unmodified tests.

A separate offline Chromium probe loaded each real stylesheet at 340px.
Keyboard Tab showed a 2px solid ring with an outside offset of 2px on
a plain button and an inset of 2px in each of eight clipping containers.
All 24 muted and amber foreground comparisons on the twelve backgrounds
passed with a minimum ratio of 5.227 to 1 in both copies.

In an independent negative control, a second linked stylesheet imported
a nested file with an unprotected clipping rule and 11px text. Exactly
the two corresponding frozen checks failed, each naming the offending
rule. A cycle, a missing import, an import outside the panel and a missing
primary link each failed separately.

## Proposed freeze

Preserve original baseline hashes and all approved retirement evidence.
If approved, verify every changed path against its last frozen bytes at
bd662fce plus only the exact patch, and separately verify final SHA-256
hashes. The safety file also retains its original approved retirement
checks using its pre-loader version. The patch can be checked without
applying it with `git apply --check --unidiff-zero refactor_audit/panel-styles.patch`.

| Proposal | SHA-256 |
|---|---|
| Complete patch | `9465dfab302cc716b7c62490f5f804d37e55f4d28cf1a7759cdc0f689188e479` |
| test/focus-rings.test.mjs | `e0209e16907cd095a455dcd2a7c6e6cfdd41cf51bc0bbcb56ed7500ea03a58de` |
| test/panel-contrast.test.mjs | `1b36162f298121ddf2f0cba756a819a66d9bc007e3e1a7a3d7e3ed40722d321e` |
| test/pagekit.test.mjs | `e256b828d600498af1718717513b5da91297296074849645d0ab8c2b2578913d` |
| test/sidepanel-safety.test.mjs | `816655b497597584bdd3efde04cc7484abb3ca41d9485a57eb41bd7a8abb7bc8` |
| test/panel/feed-view.test.jsx | `ae2ee1dc701b375f5d6babc4dd76f5aa2e61c6b956afde35619971232604ec34` |
| test/panel/screen-view.test.jsx | `1caa3572a46b73a13a18178759659c135970e36bc900e630876dd862f1f3ceb7` |
| test/panel-styles.mjs | `dcb3248726cd8fa97427f95d27976d6bb148db5c03d51f15e85f420af3855cc8` |
