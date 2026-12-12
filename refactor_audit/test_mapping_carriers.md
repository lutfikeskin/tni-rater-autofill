# Carrier checks awaiting approval

This addendum extends the [frozen mapping](test_mapping.md) without changing its
bytes. The maintainer authorized preparing these two replacements. Both original
checks are still active and byte-identical. The 18 additional cases and their
helpers were frozen in `54a44db1` with a [SHA-256 manifest](carrier-replacements.sha256).
They use the existing Vitest registration and dependencies.

## Exact decision

| Original at `98ca1566` | Proposed change after approval | What stays |
|---|---|---|
| [Provenance, line 254](../test/provenance.test.mjs#L254) | Replace the one case at lines 254–276 and its exclusive setup at 9, 11–12 and 112–253. | All other 28 cases, the shared plan fixtures, carrier sets, source and evidence checks, and the frozen [field perturbation case](../tests/replacement/logic/provenance.test.js#L352). |
| [Package, line 185](../test/package.test.mjs#L185) | Replace only the comment and three-carrier loop at lines 187–190. | All 14 tests. Lines 185–186 and 191–215 of the mixed case still exercise plain and custom carriers, no adapter, file order, hashing and cleanup. Build stamping, watcher coverage, plugin error cases and packaged ZIP checks also stay. |

No change is proposed to the actual provenance rules, schema exceptions, adapter
contract, mock carriers, CI, existing behavior cases or discovery configuration.
A private source split changes the affected fingerprints by design. Existing
log field names, hash algorithm, length and past recorded values stay intact.

## Intake fields

| Original assertion | Frozen replacement and behavior |
|---|---|
| Lines 255–259 choose the schema and index rule paths. | [Per-carrier checks](../tests/replacement/carriers/provenance.test.js#L24) use all RATERS and the correct product schema. [Direct reads](../tests/replacement/carriers/provenance.test.js#L13) retain the same first numeric index normalization. |
| Lines 116–117 and 260–264 count dotted or optional access, excluding comments. | The same comment filter and property boundary run over the entry and [reachable private modules](../tests/replacement/carriers/private-rules.js). The [graph case](../tests/replacement/carriers/provenance.test.js#L46) exercises imports, named and star re-exports, nested folders, indexed paths, dot and optional reads, line and block comments, prefixes, unreachable files, shared code and a forbidden sibling edge. Removing the last read makes the probe fail to find it. |
| Lines 118–252, 265–272 require a reason for unread fields, reject consumed fields in NOT_MAPPED and reject stale exceptions in both lists. | [Exceptions and reasons](../tests/replacement/carriers/schema-exceptions.js#L2) are an exact byte copy of lines 118–252. Both directions are asserted per carrier, including paths absent from the schema. |
| Lines 273–274 require a direct read of operations.equipVehicle for every commercial carrier. | The explicit assertion stays in the [schema checks](../tests/replacement/carriers/provenance.test.js#L24). [Three plan cases](../tests/replacement/carriers/plan-provenance.test.js#L33) read a fixture PDF and check missing, zero and $5,000 separately. They verify value, provenance, standard flag, active status and the AmWINS agent note. |
| All fields, including personal-auto discount reads. | The existing [whole-schema behavior test](../tests/replacement/logic/provenance.test.js#L352) stays. [Two additional plans](../tests/replacement/carriers/plan-provenance.test.js#L60) vary each good-student, distant-student and mature-course answer through true, false and missing. Both driver rows are checked independently on GEICO PA and Progressive PA. |

The private module boundary is `src/carriers/<id>.js` and its statically linked
`src/carriers/<id>/` tree. Shared helpers outside that tree still need their
indirect-read entries when no direct read exists. A sibling's rules cannot satisfy
the check. The direct-read check retains the original last-name heuristic. It
cannot establish that two fields with identical leaf names are used independently.
The retained field-by-field plan perturbations provide separate evidence.

| Carrier | Schema paths | Direct or rule path | Unmapped | Indirect |
|---|---:|---:|---:|---:|
| Progressive | 85 | 62 | 13 | 12 |
| GEICO | 85 | 63 | 17 | 6 |
| AmWINS | 85 | 51 | 26 | 8 |
| GEICO PA | 55 | 40 | 8 | 8 |
| Progressive PA | 55 | 45 | 4 | 6 |
| Total | 365 | 261 | 68 | 40 |

These counts match on the original and current code. Four indirect entries also
have a direct match. The original permits that overlap and prohibits overlap
with the unmapped list. Verify the original reasons with
`diff <(sed -n '118,252p' test/provenance.test.mjs) <(sed -n '2,136p' tests/replacement/carriers/schema-exceptions.js)`
before any retirement.

## Fingerprints

| Original assertion | Frozen replacement and behavior |
|---|---|
| Line 189 compares exact file lists for Progressive, AmWINS and GEICO. | [Five list cases](../tests/replacement/carriers/fingerprints.test.js#L29) compare both ID and carrier-object calls. Each list must contain the shared files in registry order, its entry, reachable private parts in lexical path order, then the same adapter last. On the original tree there are no private parts, so the three old expected arrays remain exact. Both PA carriers gain the same protection. |
| One carrier's private files cannot leak into another carrier's fingerprint. | [Registry check](../tests/replacement/carriers/fingerprints.test.js#L20) compares all registered private files with the import graph, forbids duplicates and keeps the five IDs. [Hash mutation case](../tests/replacement/carriers/fingerprints.test.js#L37) invokes the real packager and hashing code in an isolated temporary directory. Each file has a distinct inert input. Changing a private file or adapter must affect only its owner. Each shared change must affect all five. Only registered rule files change the build hash. |
| Lines 191–215 handle undeclared, absent and custom adapters, file order and missing files. | Keep these original assertions in place. The new list checks supplement them. |

The existing [full dependency check](../test/usage.test.mjs#L445) still verifies
that the plan, normalization and carrier imports match the global registry.
The mutation check exercised 23 shared files, five entries and five page adapters
on the original tree. Its input list grows with actual private imports. It uses
no live sites or client records.

## Original-code verification

An isolated archive of `0f826521` retained the approved Vitest discovery additions.
Its production sources under `src`, `scripts/lib`, `server` and `sidepanel`
match `98ca1566`. Only the five new test files were copied in and checked against
the manifest. No approved retirement was performed in this step.

| Command in that archive | Result |
|---|---|
| `node_modules/.bin/vitest run tests/replacement/carriers tests/replacement/logic/provenance.test.js --reporter=verbose` | 18 new and one retained case passed |
| `node --test test/provenance.test.mjs test/package.test.mjs` | 43 originals passed |
| `npm run typecheck` and `npm run lint` | Both passed |
| `shasum -a 256 -c refactor_audit/carrier-replacements.sha256` with the manifest from the freeze | All five files matched |

The [progress log](progress.md#phase-3) records the full post-commit checks.
