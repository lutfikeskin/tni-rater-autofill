/* oxlint-disable unicorn/no-empty-file -- JSDoc types only, by design: nothing loads this file. */
// @ts-check
// The shapes passed between the extension's parts, as JSDoc types for the type check (`npm run
// typecheck`, tsconfig.json; docs/testing.md). Comments only: nothing loads this file at run time,
// and it sits outside the folders scripts/package.mjs packages, so it is never in the package.
//
// A file checked with `// @ts-check` imports the shapes it names once, below its own imports (from
// src/ or sidepanel/; `../../types.js` from a folder below them):
//   /** @import { CarrierConfig, CarrierRule } from '../types.js' */
// An unchecked file (pagekit.js, sidepanel.js) may name them too, on the functions that make or
// read a shape: editors show it, and the check covers it once that file opts in.
//
// Kept to what the code reads. A key a carrier, rule or action declares that isn't here fails the
// check: either a misspelling, ignored at run time, or a new option to add here, with what it does.
// In a `.map(...)` callback that builds one, only with `/** @returns {CarrierRule} */` on it; never in a
// list written in front of `.map(...)`, which a comment can't type: a list of rules goes to a helper
// typed `@param {CarrierRule[]}` instead (docs/testing.md).

// ---------------------------------------------------------------------------------------------
// The client record and the plan's units

/**
 * One insurance product (line of business) registered in src/products.js.
 * @typedef {object} Product
 * @property {string} id
 * @property {string} name
 */

/**
 * Normalized US address held on `record.garaging` (shared by Layer 1 and Layer 2).
 * @typedef {object} GaragingAddress
 * @property {string | null} street
 * @property {string | null} unit
 * @property {string | null} city
 * @property {string | null} state
 * @property {string | null} zip
 */

/**
 * Provider-agnostic response from `POST /v1/address` (server/address.mjs -> src/shared/address-verify.js).
 * @typedef {object} StandardizedAddressResult
 * @property {'confirmed' | 'missing_unit' | 'unconfirmed_unit' | 'partial' | 'undeliverable'} status
 * @property {GaragingAddress & { zip4?: string | null }} standardized
 * @property {{ houseNumber: boolean, streetName: boolean }} changed
 */

/**
 * The client record normalizeIntake (src/normalize.js) makes from the intake: `product`,
 * `applicant`, `garaging`, `operations`, `vehicles`, `trailers`, `drivers`, `coverage`,
 * `priorInsurance`, `claims`, `notes`, … Typed loosely for now: its paths are read everywhere,
 * and its fields are null until the intake answers them. `product` is optional on saved records
 * from earlier builds and existing test fixtures; read it through productOf() (src/products.js).
 * @typedef {{ product?: string, [key: string]: any }} ClientRecord
 */

/**
 * Something on the intake for the agent to check (normalizeIntake).
 * @typedef {object} IntakeWarning
 * @property {string} code  the kind of problem, without client data (for the usage log)
 * @property {string} path  the record path it is about
 * @property {'check' | 'info'} level
 * @property {string} msg
 * @property {boolean} [alert]  said in red and first on the Intake step (`prior.carrier-is-quoted`:
 *   the current commercial auto policy is with a carrier the panel quotes); still a check, no stop
 */

/**
 * What normalizeIntake / readIntake makes of a TNI intake (else `{ error }`).
 * @typedef {object} IntakeResult
 * @property {string} [form]  id of the IntakeForm that read the PDF (stamped by readIntake)
 * @property {ClientRecord} record
 * @property {IntakeWarning[]} warnings
 * @property {{ fields: number, filled: number }} stats
 * @property {{ drivers: number[], vehicles: number[], trailers: number[] }} rows  the form row (1-4) each unit was read from
 * @property {Record<string, string[]>} readFrom  record path -> the form fields an answer was read
 *   from when that isn't its own box (years in business, a year established or an ownership stated
 *   in the notes: `claims_details`, `additional_notes`); the panel marks it there on the PDF
 *   (intake-source.js sourcePlace), and a correction of the notes recomputes it (normalize.js
 *   rederive, which keeps it current). Empty otherwise; absent on an intake saved before it.
 */

/**
 * One intake PDF form registered in src/intake-forms.js: detects whether a PDF's raw field map
 * belongs to this form and normalizes it into a ClientRecord for its product.
 * @typedef {object} IntakeForm
 * @property {string} id
 * @property {string} product
 * @property {string} name
 * @property {(raw: Record<string, string | boolean>) => boolean} detect
 * @property {(raw: Record<string, string | boolean>, opts?: { today?: Date }) => IntakeResult | { error: string }} normalize
 * @property {string} [error]  error message when this is the sole registered form and the PDF does not match
 */

/**
 * What the panel needs of a product, from the product's own code (src/product-parts.js): its
 * record's sections and fields, what an agent's edit recomputes, and how a client with no name is
 * said.
 * @typedef {object} ProductParts
 * @property {{ id: string, title: string, list?: string, item?: string, fields: any[][] }[]} sections  the record's sections in order: a list's (`list`) fields are paths with `[]`
 * @property {(path: string) => any} fieldInfo  a field by its path: `{ path, label, kind, options?, section? }` (src/schema.js fieldInfo)
 * @property {(record: ClientRecord, path: string, options?: any) => string[]} rederive  the answers an edit of `path` recomputes
 * @property {string} unnamed  the panel's name for a client the intake doesn't name
 * @property {boolean} aiReviews  whether Luna reviews the intake once loaded (its claims box and notes, its drivers' first names): written for commercial auto's intake (src/ai/luna.js)
 */

/** @typedef {'vehicles' | 'drivers' | 'trailers'} UnitList */

/**
 * A vehicle's or trailer's loan / lease from the intake's ownership answer (src/answers/vehicles.js
 * financing): financed, leased, or owned outright (no loan / lease). A carrier writes it in its own
 * options; no answer, or one that is none of these, is null, the agent's.
 * @typedef {'loan' | 'lease' | 'owned'} Financing
 */

/**
 * Which vehicle, driver and trailer a page is about (by index into the record's lists), and the
 * unit the panel is adding (sidepanel pickUnitToAdd: GEICO's chooser). Other record lists a path
 * names with `[]` are indexed the same way.
 * @typedef {object} ActiveUnits
 * @property {number} [vehicles]
 * @property {number} [drivers]
 * @property {number} [trailers]
 * @property {{ list: UnitList, index: number, click?: boolean } | null} [adding]
 */

/**
 * A value, or a function of the client record and the active units that gives it.
 * @template T
 * @typedef {T | ((record: ClientRecord, active: ActiveUnits) => T)} ClientValue
 */

/**
 * A form told by a question only it asks (a rule's `whenShown` / `unlessShown`).
 * @typedef {object} ShownCondition
 * @property {string} field  the question's data-model name
 * @property {string} [label]  a pattern its text must match
 * @property {UnitList} [unit]  the unit the form is for: the panel's active one
 */

/**
 * What a list offers, for a rule answered only when one of its conditions holds (a rule's
 * `onlyIf`): a limit is a choice with an amount ("$2,500", "$10,000/No deductible"), never a
 * placeholder, GEICO's hidden stand-in, "Not Included" or "I decline". The first condition that
 * holds answers: its `value`, or the rule's own.
 * @typedef {object} ListCondition
 * @property {string | null} [path]  another question's plan path, whose list is read (GEICO's Basic PIP reads Medical Payments'); none: the rule's own list
 * @property {boolean} limit  true: the list offers a limit; false: it offers none (a list off the page offers none)
 * @property {string | null} [value]  the answer when this condition holds, in place of the rule's (GEICO's Medical Payments: Not Included where it offers no limit; Basic PIP: I decline where Medical Payments offers one)
 */

// ---------------------------------------------------------------------------------------------
// TNI's rulebook as Luna reads it (src/ai/tni-rules.js, src/ai/rulebook/*.js)

/**
 * One rule of the rulebook. Luna cites it by its id (src/ai/common.js evidenceFor).
 * @typedef {object} RulebookEntry
 * @property {string} id  '<part>.<name>': general.cdl-blank, geico.um; a carrier rule names it in `tni`
 * @property {'standard' | 'intake' | 'agent' | 'workflow'} kind  standard: states a TNI answer that a
 *   carrier rule fills with `source: 'standard'` and names in `tni` (test/rulebook.test.mjs);
 *   intake: how an intake answer is read; agent: left to the agent; workflow: buttons, order, stops
 * @property {string} text  what Luna reads
 * @property {string[]} [rules]  the carrier rules this entry describes, each matched as part of a
 *   rule's `name` in its carrier (any carrier for the general part); test/rulebook.test.mjs fails
 *   when one is gone, so a change to the rule comes back to this entry. Not sent to Luna.
 */

/**
 * The general part, or one carrier's. Its section headings name the page for whoever edits it; Luna
 * gets each entry's text only, without its heading (src/ai/common.js evidenceFor).
 * @typedef {object} RulebookPart
 * @property {string} title
 * @property {{ heading: string, rules: RulebookEntry[] }[]} sections
 */

// Carrier configuration (src/carriers.js and src/carriers/*.js)

/**
 * One exact mapping for a carrier's pages, or a generic label rule (src/rules.js). How it finds
 * its field and where its value comes from: src/carriers.js; what each option does: src/plan.js
 * fieldSteps, which copies it onto the plan step.
 * @typedef {object} CarrierRule
 * @property {string} [concept]  what the question is about, for every carrier: an id of src/concepts.js CONCEPTS
 *   (owner.drives, coverage.um); test/concepts.test.mjs checks every carrier rule has one; docs/concepts.md
 *   lists each concept's questions on every carrier (`npm run concepts`). Nothing at fill time reads it
 * @property {string} [name]  what the panel calls the question
 * @property {string} [path]  a client-record path: the answer, unless `value` gives one
 * @property {(record: ClientRecord, active: ActiveUnits) => any} [value]
 * @property {ClientValue<string | null>} [source]  where its answer comes from: one of src/plan.js
 *   SOURCES (Contract 2), which test/provenance.test.mjs checks for every rule
 * @property {string} [tni]  the id of the TNI rulebook entry that states this answer (src/ai/rulebook/:
 *   general.js or this carrier's part); every rule that can be `standard` has one, which
 *   test/rulebook.test.mjs checks with the entry's kind and part (a function source counts when it
 *   returns `standard` for any record of the test's matrix, through a wrapper too). Nothing at fill time reads it
 * @property {ClientValue<string>} [kind]  a value kind (src/schema.js: bool, choice, date, int, money, state, text), or
 *   how the page kit picks it (address-suggest, first-option, pick-not, search-select, selected-option)
 * @property {string} [q]  the carrier's question id (Duck Creek)
 * @property {string} [field]  the field's data-model name
 * @property {string[]} [fieldAliases]  alternate data-model names for the same field (e.g. a server swap after fill)
 * @property {string | number} [row]  1-based entity row/column key (`adapter().row`) when a `field` or `ask`/`label` repeats across entities (e.g. GEICO PA `.ssp-grid`, License History, Quote Summary per-vehicle coverages)
 * @property {string | string[]} [ask]  the question's exact text(s)
 * @property {string} [askAfter]  the first such question after this one, when its text repeats
 * @property {string} [selector]  a CSS selector
 * @property {string} [label]  a pattern on the field's label (rules.js format)
 * @property {string} [not]  a pattern the label must not match
 * @property {string[]} [notWithin]  never a field inside these (the carrier's `rowSections`)
 * @property {string | string[]} [page]  only on these pages
 * @property {string | string[]} [notPages]
 * @property {boolean} [pageOnly]  its data-model name only on its own pages
 * @property {string | string[]} [steps]  only on these steps of a one-address application
 * @property {ClientValue<ShownCondition | null>} [whenShown]
 * @property {ClientValue<ShownCondition | null>} [unlessShown]
 * @property {'select' | 'radio' | 'checkbox' | 'text'} [control]
 * @property {ClientValue<string | null>} [scope]  vehicle, trailer, driver or policy
 * @property {ClientValue<number | null>} [scopeIndex]
 * @property {boolean} [trailers]  with scope vehicle: a step for each trailer too, after the vehicles' (src/plan.js)
 * @property {UnitList} [repeat]  one step per unit of this list
 * @property {(record: ClientRecord, active: ActiveUnits) => string} [repeatSelector]
 * @property {{ selector: string, path: string }} [witness]  the unit's row: the one showing its value
 * @property {ClientValue<string | null>} [note]  left to the agent with this note, never filled
 * @property {ClientValue<string | null>} [warn]  filled, and marked for the agent to confirm
 * @property {ClientValue<string | null>} [emptyNote]
 * @property {ClientValue<boolean>} [ignore]
 * @property {boolean} [every]  with `ignore`: the rule claims every control its locator finds, not only the first (GEICO's gateway product boxes, one rule for all)
 * @property {ClientValue<boolean>} [verifyOnly]  checked against the intake, never typed
 * @property {boolean} [clientFact]  the agent's when the intake leaves it without an answer
 * @property {boolean} [optional]
 * @property {boolean} [each]  several free controls match: the first answers it, where otherwise none would (src/kit/locator.js; Progressive's two Business Type boxes)
 * @property {boolean} [hidden]  its control (by `selector`) is filled while the page hides it
 * @property {ClientValue<boolean | 'lower'>} [replace]  our answer replaces a differing one already on the page (a
 *   lookup's, or a bulk helper's such as AmWINS' "Default all answers to No"); `'lower'` replaces a
 *   choice only when the currently selected numeric dollar limit strictly exceeds the target limit
 *   (never raises, never replaces declined/non-dollar choices: GEICO PA UMBI/UMPD capping); a function: only for these clients
 * @property {boolean} [trustPage]  an answer already on the page that differs from the rule's is kept, with no item saying it differs
 * @property {boolean} [masked]  the page masks typed text after save (e.g. "*****1234" on Progressive PA License Number): treat a matching masked value as agreeing with the written answer
 * @property {boolean} [keepChoice]
 * @property {boolean} [keepPreset]  a choice the carrier already made (a pre-selection, such as Progressive's anti-theft device from its VIN lookup, or GEICO's anti-theft radio) is kept as it is, without a check, also with Replace existing answers: only an empty one is answered (or left to the agent when `source` is `'fact'`)
 * @property {boolean} [keepUnlisted]  a list without the answer that already holds the page's own (not Other): kept, with a check naming the answer (GEICO's cities for the ZIP, W43-35)
 * @property {string} [firstNot]  with `kind: 'first-option'`: a first option matching this pattern is not picked; the question is the agent's, with `unofferedNote` (Progressive's Primary Business Address listing "Enter a different address" first)
 * @property {boolean} [whenOffered]
 * @property {{ count: string, one?: string, after: string, name: string }} [orMost]
 * @property {ClientValue<string | null>} [waitFor]
 * @property {boolean} [registeredName]
 * @property {(record: ClientRecord, active: ActiveUnits) => string[] | null} [businessNames]
 * @property {(record: ClientRecord, active: ActiveUnits) => string[] | null} [labelHas]
 * @property {string} [labelNote]
 * @property {ClientValue<ListCondition[] | null>} [onlyIf]  answered only when one of these holds, with the first one's value if it has one (GEICO's Medical Payments: $5,000 where it offers a limit, Not Included where it offers none); otherwise the agent's alone (manual only), with `onlyNote`
 * @property {string} [onlyNote]
 * @property {ClientValue<string | null>} [unofferedNote]  a list without the answer, which no helper shows later (GEICO's Medical Payments without $5,000): the agent's alone at once, with this note, instead of a failure
 * @property {ClientValue<boolean>} [belowMinimum]  a split liability limit below every limit the list offers (the state's list starts higher) takes the list's lowest, as a TNI standard replacing the intake's limit (personal auto, TNI, 2026-12-19); never a limit missing from the middle or above the top
 * @property {boolean} [exactOnly]  the answer or an alias is an option exactly, else no option: never the one option beginning with or containing its words (GEICO PA's "No" is not the single "No, <reason>")
 * @property {string[]} [needs]  the rules (their `q`) whose answer on the same unit the page needs before it offers this one (GEICO's collision, rental and road service behind comprehensive): while one of them is being given again this waits, and when one doesn't take, the unit gets one needs-you item naming them all instead of a failure each
 * @property {boolean} [checkNumber]
 * @property {{ id: string, part: 'section' | 'limit' | 'question' }} [section]  a question of a coverage section the carrier declares (`sections`): of its open section, its limit (in the section and in the row once Done), which the section's Done (`verify: { closed }`) checks, or another question of that coverage (`question`: Progressive's reefer breakdown, which re-arms cargo's Done but isn't checked)
 * @property {string} [group]
 * @property {ClientValue<string | null>} [summaryAfter]
 * @property {ClientValue<string[]>} [choiceAliases]  other words for the answer, in order, as an option reads; a yes/no answer
 *   takes only Yes, No and these, so they are the step's own value's (Progressive's "Yes, match Motor Truck Cargo limits" only with Yes)
 * @property {StandardMeta} [std]  how this standard rule writes a shared TNI amount (src/standards.js
 *   STANDARD_IDS), for a hook that may replace the amount; nothing at fill
 *   time reads it without one. test/std-metadata.test.mjs holds it to the rule
 * @property {boolean} [matchStart]  a choice is an option reading as the answer or an alias, or beginning with
 *   it, never one that only mentions it further on (Progressive's business type lists: "<name> <description>",
 *   and "Auto Hauler (For Hire Trucking)" is not For Hire Trucking)
 * @property {boolean} [matchName]  a choice is only the one option naming the same company as the answer, case,
 *   punctuation, spacing, a closing company suffix (Inc, LLC) and a "(formerly …)" note aside; never a near name
 *   or a fallback (Progressive's ELD vendors: "Garmin" is not "Garmin International")
 * @property {ClientValue<string | null>} [fallback]
 * @property {ClientValue<string | null>} [search]  what is typed to narrow a type-ahead list before the pick: a
 *   select2 list (`search-select`), or an ExtJS combo (Progressive's LA business description: "Trucking"), whose
 *   answer is then picked among the results only
 * @property {ClientValue<string | null>} [withOption]
 */

/**
 * A carrier button the fill may click (a lookup, Add Driver, Recalculate, …): src/plan.js
 * actionSteps resolves it for the client and says what each option does. Never Continue, Bind,
 * Submit or Buy: those are the carrier's `advance` or the agent's.
 * @typedef {object} CarrierAction
 * @property {string} id
 * @property {string} [tni]  the TNI rulebook entry the click carries out, as a rule's `tni` (GEICO's
 *   permanent-lease Yes for NTL); optional, and test/rulebook.test.mjs counts it for its entry
 * @property {ClientValue<string | null>} [text]  a pattern on the button's words
 * @property {string} [token]  a string in its id, href or onclick
 * @property {string} [near]
 * @property {string} [within]
 * @property {string} [opener]  a menu button that shows it
 * @property {string | string[]} [page]
 * @property {string | string[]} [steps]
 * @property {(record: ClientRecord, active: ActiveUnits) => boolean} [when]  clicked only for these clients
 * @property {'vehicle' | 'driver' | 'trailer' | null} [scope]  tracked per unit; a value, never a function (src/plan.js names the action by it)
 * @property {ClientValue<number | null>} [scopeIndex]
 * @property {string} [label]  what the panel calls it
 * @property {ClientValue<string | null>} [missing]  what the panel says when it can't be clicked
 * @property {boolean} [markable]  its reminder (`missing`) has a Mark done that marks the helper done for the tab: only for a step the agent does instead, never a hold the page settles (`resolvedBy`) or a question answered on the Intake step
 * @property {ClientValue<string | null>} [unfinished]
 * @property {ClientValue<string[]>} [after]  record paths whose answers must be on the page first
 * @property {ClientValue<string[]>} [afterAny]
 * @property {ClientValue<string[]>} [unless]
 * @property {ClientValue<string | null>} [unlessSelector]
 * @property {ClientValue<string[]>} [unlessActions]
 * @property {ClientValue<string[]>} [afterActions]
 * @property {ClientValue<string[]>} [afterPages]
 * @property {ClientValue<[string, string] | null>} [afterValue]  a path and a pattern its choice must match
 * @property {ClientValue<string[]>} [doneWhen]
 * @property {ClientValue<string[]>} [heldBy]
 * @property {string} [resolvedBy]
 * @property {ClientValue<string[]>} [settledByPages]  a needs-you helper item (`missing`) is settled once the agent has been to one of these pages; no carrier uses it since Progressive's general liability became automatic (2026-10-20)
 * @property {string} [nudge]  the path of an answer given again, once, when this button shows only after the page took that answer and hasn't shown (Progressive's Done with this coverage after the cargo commodity)
 * @property {{ all?: string[], any?: string[], answered?: boolean }} [shownBy]
 * @property {ClientValue<boolean>} [needsPremium]
 * @property {ClientValue<boolean>} [needsRecalculation]
 * @property {ClientValue<ActionVerify | null>} [verify]
 * @property {ClientValue<string | null>} [ratedBy]  with `verify: 'premium'`, a selector the page draws only once it rated (GEICO's pay plans)
 * @property {ClientValue<number | null>} [quietMs]  how long the page is quiet before the click
 * @property {boolean} [moveOn]
 * @property {boolean} [loads]
 * @property {boolean} [unique]
 * @property {boolean} [immediate]
 * @property {boolean} [inFrame]  clicked in whichever frame shows it (helpers are otherwise the top frame's): a popup drawn in a frame of its own
 * @property {boolean} [skipIfProtected]
 * @property {boolean} [waitRequired]
 * @property {boolean} [whenClear]  only once nothing on the page is left for the agent
 * @property {boolean} [once]  once a quote
 * @property {boolean} [keepAnswers]  answers checked once its result shows (GEICO's Recalculate)
 * @property {ClientValue<string | null>} [reopen]  button text pattern clicked during `keepAnswers` verification when recalculation collapses editable controls (GEICO PA's Edit)
 * @property {boolean} [kitClick]  clicked by the kit even where the carrier presses its buttons from the page's own world (`pressInPage`): GEICO's Print Quote Proposal
 * @property {boolean} [onBlankPage]  clicked even while its page shows no field (a page of tiles: Progressive's Most Common Vehicles); any other helper on a page the plan has questions for waits until one shows (W44-03)
 */

/**
 * How a click is known to have worked (pagekit fill): its result shows the premium, reveals more,
 * starts a download, the button goes, a coverage closes, `appears` matches more than before, or the
 * page is now `page` (a click that opens another page; with `loads`, waited for).
 * `{ closed }`: a coverage section of the carrier's `sections` closed (in a plan step, with its `words` and `anyLimit`).
 * @typedef {'premium' | 'revealed' | 'download' | 'gone' | { closed: string, words?: string | null, anyLimit?: boolean } | { appears: string } | { page: string }} ActionVerify
 */

/**
 * The carrier's Continue: clicked once nothing on the page is left for the agent (pagekit fill
 * `advance`, after src/units.js advanceFor).
 * @typedef {object} CarrierAdvance
 * @property {string} text  a pattern on the button's words
 * @property {string} [listed]  a unit list's Continue, once every intake unit is on it (GEICO's Looks Good)
 * @property {string[]} [pages]  only on these pages (by page name); a carrier lists these or `steps`, else no Continue anywhere (advanceFor)
 * @property {string[]} [steps]  only on these steps (one-address applications)
 * @property {string[]} [exceptPages]  never on these pages (a second fence beside `pages`)
 * @property {string} [notWithin]  never a button inside this
 * @property {boolean} [byForm]  continued per form and button
 * @property {number} [quietMs]  how long the page is quiet first; a fill that gave answers waits for that before it ends and answers what was drawn meanwhile
 */

/**
 * The business classes a carrier's rules were checked for (src/plan.js supportedClass).
 * @typedef {RegExp | { re: RegExp, whatHaul?: boolean }} SupportedClass
 */

/**
 * One entry of the side panel's page strip: its pages, or the one-address step it is.
 * @typedef {object} QuoteStep
 * @property {string} name
 * @property {string[]} [pages]
 * @property {string} [step]
 */

/**
 * @typedef {object} UnitListSpec  a step's list of the quote's units (src/units.js)
 * @property {string[]} steps
 * @property {string} selector
 * @property {UnitList[]} lists
 * @property {(record: ClientRecord, list: UnitList, index: number) => string} [missing]  what the panel says of an intake unit the list on screen doesn't have and no helper adds (src/units.js unitMissing, W44-01)
 */

/**
 * @typedef {object} UnitNameSpec  a form that names its unit ("Questions about <name>")
 * @property {string} page
 * @property {UnitList} list
 * @property {string} text  a pattern whose first group is the name
 */

/**
 * @typedef {object} StopButton  a screen without a step of its own, known by a button only it shows (src/carriers.js stopScreen)
 * @property {string} button  a pattern on the button's words
 * @property {string | ((record: ClientRecord) => string)} note  what the panel says there
 * @property {boolean} [stopped]  the carrier's stop, not the agent's step (GEICO's referral, W44-04): the dock and the note above the answers are red, as a stop page's
 */

/**
 * How the side panel presents a carrier (audit 2026-11-07, UX-14: these were written into the panel's
 * code): its logo in the header and on the "open a rater" card, the agent portal that card's logo
 * opens in a new tab (a navigation the agent asks for; nothing is filled there), the product named
 * under the carrier on a page outside the quote's steps, and the business classes its rules were
 * written for, as review mode says them (they describe `supportedClasses`, which decides).
 * @typedef {object} CarrierDisplay
 * @property {string} logo  the image's path from sidepanel/ (`assets/raters/<carrier>.<ext>`)
 * @property {string} portalUrl  the carrier's agent home page, on one of its `hosts`
 * @property {string} product  "Commercial auto"
 * @property {string} classesSaid  "expediters and general freight", after "<carrier>'s rules cover"
 */

/**
 * A carrier's settings and mappings (src/carriers.js describes each). `practice` is set by
 * carrierForUrl on the repository's practice pages, never by a carrier file.
 * @typedef {object} CarrierConfig
 * @property {string} id
 * @property {string} name
 * @property {string} product  product id from src/products.js (e.g. 'commercial-auto')
 * @property {RegExp[]} hosts  also needs a manifest.json host permission
 * @property {CarrierDisplay} [display]  how the panel shows it; every carrier with rules has one (test/carriers.test.mjs)
 * @property {CarrierRule[]} rules
 * @property {CarrierAction[]} [actions]
 * @property {CarrierAdvance} [advance]
 * @property {'MAIN'} [world]  the page script in the page's own JavaScript world (ExtJS)
 * @property {boolean} [pressInPage]  buttons pressed from the page's own world (src/content/page-press.js)
 * @property {string} [pageAdapter]  the carrier's page adapter (src/content/carriers/<carrier>.js: how its own widgets hold values, name questions and show the page busy), injected before the fill engine; none for plain HTML forms
 * @property {RegExp | null} [autoFillUrl]  null on a practice page
 * @property {RegExp | null} [layoutUrl]
 * @property {RegExp} [quoteStartClick]  the text of the button that starts a new quote, where the carrier also lets an agent open an existing one from a list in the same place (GEICO's gateway, Progressive's quote search): a tab binds to the loaded intake on reaching the quote only after the agent's own click on it (quote-owner.js); without it, reaching a quote from a start page is evidence enough
 * @property {boolean} [quoteStartBounce]  with `quoteStartClick`: the carrier's own start goes out of the quote to its start page and back within seconds (GEICO's gateway `/`), so a started tab binds again on that return, once, within 30 s of first binding and with no click of the agent's between (quote-owner.js); absent, a tab that left the quote waits for the agent's Fill
 * @property {RegExp} [fillOnDraw]
 * @property {string[]} [layoutSteps]
 * @property {QuoteStep[]} [quoteSteps]
 * @property {string[]} [premiumPages]  pages (or one-address steps) where the carrier quotes its premium (src/premium.js premiumHere); omit while unknown
 * @property {boolean} useGenericRules  whether the generic label rules (src/rules.js) fill this carrier's pages
 *   too: only when true (AmWINS, the local test page), so a new carrier opts in after checking them (audit
 *   2026-11-07, CARR-09)
 * @property {{ [id: string]: { words?: string, anyLimit?: boolean } }} [sections]  coverage sections a page adds and closes (Progressive's cargo,
 *   general liability, trailer interchange): rules tagged `section: { id, part }` are its questions; a helper with `verify: { closed: id }`
 *   is its Done, accepted once none of its questions show and its row keeps the limit (`words`: a regular expression, case-insensitive, for
 *   the row's text whose amounts show the intake's; `anyLimit`: any limit counts when the intake gives none)
 * @property {string[]} [rowSections]
 * @property {SupportedClass[]} [supportedClasses]
 * @property {boolean} [replaceChoices]
 * @property {boolean} [batch]
 * @property {{ pages: string[], key: string }} [quoteState]
 * @property {string[]} [vehicleSteps]
 * @property {string[]} [driverSteps]
 * @property {string} [vehicleList]
 * @property {string[]} [vehiclePages]
 * @property {string[][]} [sharedEditPages]  groups of pages that show the same questions: an agent's edit on one protects the answer on the others, the first of each group is where the panel files it (scope.js editScope)
 * @property {string} [trailerList]
 * @property {string[]} [trailerPages]
 * @property {string} [trailerPage]
 * @property {string} [driverList]
 * @property {string} [driverPage]
 * @property {UnitListSpec[]} [unitLists]
 * @property {UnitNameSpec[]} [unitNames]
 * @property {UnitPager} [unitPager]  a page that draws the units' rows a few at a time behind group buttons (Progressive's Rates: "1-3", "4-5"); the fill presses each other group, then its own again (pagekit fill `pager`)
 * @property {(record: ClientRecord) => number} [listedDriver]  the intake driver the carrier lists itself, -1 for none
 * @property {(record: ClientRecord) => number} [omittedDriver]  the intake driver the carrier's quote leaves out (GEICO: the owner's row, the first, when the intake says the owner doesn't drive or marks that row Excluded): never added, never an Add Driver form's, not a row of its driver list; -1 for none
 * @property {{ [page: string]: string | null | ((record: ClientRecord) => string | null) }} [agentPages]
 * @property {{ [page: string]: string }} [warnPages]  agent pages whose note is a yellow warning box with this title, not a line of text (Progressive's NoHit: "Owner not verified", W44-14)
 * @property {{ [page: string]: string | { note: string, stopped?: boolean } }} [stopPages]  pages that stop automatic filling: a string (or `stopped !== false`) is a carrier refusal shown in red; `{ note, stopped: false }` is an agent-only page such as payment, shown in a quiet card and not counted as a refusal
 * @property {{ [step: string]: string }} [stopSteps]
 * @property {{ [name: string]: StopButton }} [stopButtons]
 * @property {{ [step: string]: string }} [stepNotes]
 * @property {string} [finishedBy]  the action (its id) whose click ends the quote where TNI stops on this rater (GEICO's Print Quote Proposal, Progressive's Print, Email, Fax): clicked, on its step or page, with nothing left for the agent, the panel says "Quote done" (sidepanel quoteFinished); its click where it wasn't done, or was changed or re-armed since, chimes (noteQuoteDone)
 * @property {{ id: string, steps: string[], left: string[], said: string, sub: string }} [finishedAt]  where the quote ends at a step instead of a button (AmWINS: Underwriting, with only the Declaration left for the agent): a fill there that leaves the agent nothing but the `left` items (by rule name) is the quote done: Review page says "Quote done", the dock says `said` and `sub`, and the chime sounds once a quote (`id` kept with the tab's done actions; sidepanel quoteFinished, rememberFill)
 * @property {string} [finishedSaid]  the dock's title then, in place of "The quote proposal is printed" (Progressive: "Print, Email, Fax was clicked")
 * @property {string[]} [newQuestionsOnlySteps]
 * @property {string[]} [keepTakenBack]
 * @property {boolean} [continueRetry]  false: a Continue whose page didn't move is never clicked a second time (GEICO, FL live run 4); otherwise it is, once (sidepanel/panel/fill.js)
 * @property {boolean} [practice]
 */

// ---------------------------------------------------------------------------------------------
// The plan (src/plan.js buildPlan), sent into the page with the fill

/**
 * A field step: one question's answer, resolved for this client, and how the page kit finds its
 * field. Most keys are the rule's, resolved (src/plan.js fieldSteps).
 * @typedef {object} FieldStep
 * @property {number} id
 * @property {string} path
 * @property {string} name
 * @property {string} kind
 * @property {string | null} source  one of src/plan.js SOURCES
 * @property {boolean} standard
 * @property {boolean} reviewRequired
 * @property {boolean} manualOnly
 * @property {boolean} [ruleError]  its rule threw while the plan was built: no answer, the agent's
 * @property {true} [edited]  its answer reads a record path the agent set or corrected in the panel
 * @property {string | null} q
 * @property {string | null} tni  the TNI rulebook entry its rule names (CarrierRule `tni`)
 * @property {string | null} [concept]  its rule's concept (CarrierRule `concept`), stable across quotes and carriers
 * @property {{ id: string, amount?: string, tni?: string, ask?: boolean }} [agentDefault]  the agent's own default
 *   the step took (src/agent-defaults/overlay.js): its standard, the amounts said, or "Ask me"
 * @property {string} [defaultInfo]  why the agent's default didn't apply here (a state's own exception); shown in
 *   the report only, never a note (a step with a note is left to the agent)
 * @property {string | null} field
 * @property {string[] | null} [fieldAliases]
 * @property {string | null} row
 * @property {string[] | null} ask
 * @property {string[] | null} pages
 * @property {string[] | null} steps
 * @property {{ field: string, label: string | null, unit: UnitList | null } | null} whenShown
 * @property {{ field: string, label: string | null, unit: UnitList | null } | null} unlessShown
 * @property {string | null} control
 * @property {boolean} pageOnly
 * @property {string[] | null} notPages
 * @property {string | null} askAfter
 * @property {string | null} waitFor
 * @property {boolean} each
 * @property {boolean} optional
 * @property {boolean} registeredName
 * @property {{ id: string, part: 'section' | 'limit' | 'question' } | null} section
 * @property {string | null} selector
 * @property {string | null} re  the rule's `label` pattern
 * @property {string | null} ex  the rule's `not` pattern
 * @property {string[] | null} notWithin
 * @property {string | null} note
 * @property {boolean} ignore
 * @property {boolean} every
 * @property {boolean} verifyOnly
 * @property {boolean | 'lower'} replace
 * @property {boolean} trustPage
 * @property {boolean} masked
 * @property {boolean} keepChoice
 * @property {boolean} keepPreset
 * @property {boolean} keepUnlisted
 * @property {string | null} firstNot
 * @property {boolean} whenOffered
 * @property {{ count: string, one: string | null, after: string, name: string } | null} orMost
 * @property {boolean} hidden
 * @property {string | null} group
 * @property {string | null} emptyNote
 * @property {string | null} warn
 * @property {string | null} summaryAfter
 * @property {string[]} choiceAliases
 * @property {boolean} matchStart
 * @property {boolean} matchName
 * @property {string | null} scope
 * @property {number | null | undefined} scopeIndex
 * @property {string[] | null} vehicleHint  the unit's year, make and model, which pick its row
 * @property {string | null} [vehicleId]  the unit's normalized VIN (>= 11 chars), used to disambiguate identical year/make/model rows on CoveragesRates
 * @property {boolean | null} activeVehicle
 * @property {{ list: 'vehicles' | 'trailers', index: number, name: string } | null} [unit]  the unit whose row a per-unit step takes (its year, make and model as `name`): a page whose `unitPager` shows a few units at a time pages until each unit's row was read, and names a unit none read as
 * @property {string[] | null} businessNames
 * @property {string[] | null} labelHas
 * @property {string | null} labelNote
 * @property {{ path: string | null, limit: boolean, value: string | null }[] | null} onlyIf
 * @property {string | null} onlyNote
 * @property {string | null} unofferedNote
 * @property {boolean} belowMinimum  the rule's belowMinimum, resolved
 * @property {boolean} exactOnly  the rule's exactOnly
 * @property {string[] | null} needs  the rule `q`s whose answer on the same unit the page needs first (CarrierRule `needs`)
 * @property {string | null} fallback
 * @property {boolean} checkNumber
 * @property {string | null} search
 * @property {string | null} withOption
 * @property {any} value  null when there is none
 * @property {string[] | null} from  a derived answer's evidence: the record paths it read
 * @property {{ selector: string, path: string, value: any } | null} witness
 * @property {Resolution} resolution  the answer, how it was decided, why, and what it needs (src/resolution.js stepResolution, from the fields above)
 */

/**
 * One answer's resolution (src/resolution.js), built from a plan step's or a report item's own
 * fields and always agreeing with them (test/resolution.test.mjs). The panel and the AI read it
 * (resolution.js resolutionOf), and so does the usage log (usage.js fieldWhy), which logs the same
 * fields as before.
 * @typedef {object} Resolution
 * @property {any} answer  the answer the rules give (the step's `value`), null when there is none: open, the agent's, or an unfamiliar question
 * @property {string | null} method  how it was decided: the step's `source` (intake, derived, standard, fact, attestation), null for a rule without one
 * @property {string | null} explanation  why, in the agent's words: a step's `note`, else its `warn`; an item's `note`, else its `reason`
 * @property {'answered' | 'confirm' | 'review' | 'open' | 'agent' | 'kept' | 'failed' | 'unknown'} status  what it needs:
 *   answered: given, nothing to do; confirm: given, the agent checks it (a `warn`, a check item);
 *   review: given, a review-mode standard the agent confirms (`reviewRequired`); open: no answer
 *   (the intake is silent), the agent's or the AI's; agent: the agent's alone, never the AI's
 *   (`manualOnly`); kept: left as the page has it (a step's `ignore` or `verifyOnly`, the report's
 *   `kept`); failed and unknown: the report's lists of those names
 */

/**
 * An action step: a carrier button, resolved for this client (src/plan.js actionSteps). `action`
 * is its id, per unit where it is scoped to one (`addDriver:1`); `baseAction` the carrier's id.
 * @typedef {object} ActionStep
 * @property {string} id
 * @property {'action'} kind
 * @property {string} action
 * @property {string} baseAction
 * @property {string} path
 * @property {string} name
 * @property {string[]} pages
 * @property {string[] | null} steps
 * @property {string | null} text
 * @property {string | null} token
 * @property {string | null} near
 * @property {string | null} within
 * @property {boolean} moveOn
 * @property {boolean} loads
 * @property {boolean} unique
 * @property {string | null} label
 * @property {string | null} missing
 * @property {boolean} markable
 * @property {string[]} heldBy
 * @property {string | null} resolvedBy
 * @property {string[]} settledByPages
 * @property {string | null} opener
 * @property {string | null} nudge
 * @property {boolean} immediate
 * @property {boolean} inFrame
 * @property {boolean} skipIfProtected
 * @property {string[]} after
 * @property {string[]} afterAny
 * @property {string[]} unless
 * @property {string | null} unlessSelector
 * @property {string[]} doneWhen
 * @property {boolean} waitRequired
 * @property {boolean} whenClear
 * @property {number | null} quietMs
 * @property {boolean} once
 * @property {boolean} keepAnswers
 * @property {string | null} reopen
 * @property {boolean} kitClick
 * @property {boolean} onBlankPage
 * @property {string | null} unfinished
 * @property {string[]} unlessActions
 * @property {string[]} afterActions
 * @property {string[]} afterPages
 * @property {[string, string] | null} afterValue
 * @property {boolean} needsPremium
 * @property {boolean} needsRecalculation
 * @property {ActionVerify | null} verify
 * @property {string | null} ratedBy
 * @property {{ all: string[], any: string[], answered: boolean } | null} shownBy
 * @property {'vehicle' | 'driver' | 'trailer' | null} scope
 * @property {number | null | undefined} scopeIndex
 * @property {null} value
 */

/** @typedef {FieldStep | ActionStep} PlanStep */

/**
 * A standard rule's description of the one shared TNI amount it writes (CarrierRule `std`). Each
 * function, given TNI's amount (STANDARD_IDS[id]()), gives exactly what the rule itself gives wherever
 * `applies` holds; given another amount, the same words with that amount.
 * @typedef {object} StandardMeta
 * @property {string} id  a key of src/standards.js STANDARD_IDS (medPay, umCsl, compDeductible, collDeductible, rental)
 * @property {(amount: any) => any} write  the rule's value
 * @property {(record: ClientRecord, active: ActiveUnits) => boolean} [applies]  false where the rule gives
 *   an exception of its own (GEICO's Texas UM split): there the amount isn't this standard's
 * @property {(amount: any) => string} [name]  the rule's name, when it states the amount
 * @property {(amount: any) => string[]} [aliases]  the rule's choiceAliases, when they state it
 * @property {(amount: any) => string} [unofferedNote]  the rule's unofferedNote, when it states it
 */

/**
 * A hook buildPlan calls with each field step and the rule it came from, before the step's resolution
 * is decided; the step it returns is the plan's.
 * @typedef {(step: Omit<FieldStep, 'resolution'>, rule: CarrierRule, context: { record: ClientRecord, carrier: CarrierConfig | null, active: ActiveUnits }) => Omit<FieldStep, 'resolution'>} StepOverlay
 */

/**
 * buildPlan's options.
 * @typedef {object} PlanOptions
 * @property {StepOverlay | null} [overlay]
 * @property {((error: unknown, at: RuleErrorAt) => void) | null} [onRuleError]  told of each rule
 *   that threw while the plan was built; that rule's step is the agent's (`ruleError`)
 * @property {string[] | null} [edited]  the record paths the agent set or corrected in the panel, and those
 *   recomputed from them (the intake's agentEdited and agentDerived): a step reading one is `edited`
 */

/**
 * Which rule threw while a plan was built (src/plan.js fieldSteps): the rule's own names, never a
 * value from the record.
 * @typedef {object} RuleErrorAt
 * @property {string | null} carrier
 * @property {string | null} concept
 * @property {string | null} q
 * @property {string | null} name
 */

// Agents' own defaults (src/agent-defaults/)

/** An amount a default picks: a limit or deductible, or rental's daily amount and maximum. @typedef {number | { perDay: number, max: number }} DefaultChoice */

/**
 * A TNI standard an agent may replace (src/agent-defaults/registry.js).
 * @typedef {object} DefaultEntry
 * @property {string} id  a key of src/standards.js STANDARD_IDS; the rules carrying it in `std` are its targets
 * @property {string} label  what the panel calls it
 * @property {Record<string, DefaultChoice[]>} choices  `all`: what every carrier sells (the TNI defaults page);
 *   per carrier id: what that carrier lists (Advanced)
 * @property {{ carrier: string, concept?: string, tni?: string, std?: string }[]} dependents  rules whose own TNI
 *   answer assumes this standard is TNI's: they become the agent's when it is replaced or asked
 * @property {boolean} [locked]  TNI's answer always; nothing stored replaces it
 */

/**
 * An agent's defaults profile, as stored: basic defaults for every carrier (`values`), and a carrier's
 * own (`carriers`, Advanced), each a registry id's { value } or { ask: true }.
 * @typedef {object} DefaultsProfile
 * @property {string} [id]  random, never the agent's initials
 * @property {string} [name]
 * @property {Record<string, { value: DefaultChoice } | { ask: true }>} [values]
 * @property {Record<string, Record<string, { value: DefaultChoice } | { ask: true }>>} [carriers]
 */

/** The defaults in force on one carrier: registry id -> { value } or { ask: true }, only those differing from TNI's. @typedef {Record<string, { value: DefaultChoice } | { ask: true }>} EffectiveDefaults */

// ---------------------------------------------------------------------------------------------
// The fill (src/kit/pagekit.js `fill`)

/**
 * What the side panel passes the page kit's fill (sidepanel fillOptions; pagekit fill says what
 * each does). Every key is optional: the kit has a default for each.
 * @typedef {object} FillOptions
 * @property {boolean} [overwrite]
 * @property {number} [maxRounds]
 * @property {string[]} [skip]  field keys the agent edited
 * @property {boolean} [keepMarks]
 * @property {string[]} [doneActions]
 * @property {boolean} [replaceChoices]
 * @property {string[]} [visitedPages]
 * @property {CarrierAdvance | null} [advance]
 * @property {boolean} [batch]
 * @property {string[]} [doneSteps]
 * @property {string[]} [stopPages]
 * @property {string[]} [stopSteps]
 * @property {string[]} [layoutSteps]  known headings of a single-address application
 * @property {string[] | null} [premiumPages]  pages (or one-address steps) where the carrier quotes its premium (carrier.premiumPages)
 * @property {any} [units]
 * @property {{ steps?: { [step: string]: string[] }, stepUnits?: { [step: string]: any }, units?: { [list: string]: string[] }, forms?: { [id: string]: string[] } } | null} [skipBy]
 * @property {{ steps: string[], keys: { [key: string]: true } } | null} [takenBack]  the steps where the page takes
 *   answers back (carrier `keepTakenBack`) and the keys earlier fills answered
 * @property {boolean} [hold]
 * @property {any} [confirmed]  the page's receipt as the agent approved it
 * @property {string | null} [run]
 * @property {number} [loadResultMs]
 * @property {number} [budgetMs]  how long the fill may run in all (FILL_BUDGET_MS, 5 minutes), then it stops as on Stop
 * @property {string[]} [filledBefore]
 * @property {string | null} [expectPage]
 * @property {{ list: UnitList, text: string, names: string[][], active: number, label: string } | null} [formUnit]
 *   a form that names its unit (carrier `unitNames`): each intake unit's name words, and the plan's unit
 * @property {{ [key: string]: { path: string | null, shown: string | null } }} [givenBefore]  what this tab's fills
 *   gave, by field key: one now showing otherwise is kept (pagekit `changedSince`), or replaced when it
 *   shows another unit's answer (`givenForOtherUnit`)
 * @property {UnitPager | null} [pager]  the carrier's `unitPager`
 * @property {boolean} [restarted]  the kit's own: a frame's fill begun again on the page it turned into (pagekit fill)
 * @property {number | null} [deadline]  the kit's own: when that fill's time in all ends, the time of the fill it began again from
 * @property {boolean} [trace]  a developer recording runs on the tab: the kit says what it waits
 *   for, answers and presses as `rater-trace` events (pagekit `kitTrace`, docs/developer-recording.md)
 * @property {boolean} [openDownloadInPanel]  in MAIN world, return a same-origin `target="_blank"`
 *   download/preview link URL on `FillReport.openDocumentUrl` instead of calling `.click()` in page
 *   world (where Chrome's popup blocker swallows async clicks without a user gesture)
 */

/**
 * Group buttons that show a few units' rows at a time (Progressive's Rates, FL live run
 * 2026-10-28: "1-3" and "4-5" for four vehicles and a trailer, the shown group's button disabled).
 * @typedef {object} UnitPager
 * @property {string[]} pages  the pages that page
 * @property {string} text  a group button's words (a pattern)
 * @property {string} [current]  a selector around the shown group's button (besides disabled or tabindex -1)
 */

/**
 * Why an answer didn't go in, as a stable code: the kit branches on it, the usage log keeps it
 * (`fill_field`'s `code`), and the reviews count by it, so rewording the `reason` people read changes
 * none of them. Set by the kit where it gives up (src/kit/apply.js, cursor.js, pagekit.js, guard.js,
 * drivers/, the carriers' page code); a test checks every failure there carries one.
 * - `option.no-match`: the list has no option for the answer; `option.ambiguous`: a searched list
 *   showed several or no confident match
 * - `answer.not-kept`: the page took it and then didn't keep it (tried again once); `answer.refused`:
 *   a widget didn't take the choice (Progressive's lists); `answer.cleared`: the page emptied
 *   it (format); `answer.too-long`; `answer.invalid`: the page marks it invalid, or a yes/no field got
 *   another answer; `answer.changed`: the page or the carrier changed it after the fill (a server
 *   response, Recalculate); `answer.agent-edited`: the agent changed that question meanwhile
 * - `field.read-only`; `field.vanished`: the field went away on the answer; `field.missing`: the
 *   question is no longer on the page; `field.changed`: it changed since the AI read it
 * - `page.unsettled`: the page didn't settle after the answer; `page.changed`: the page or frame
 *   changed since the AI read it; `page.stop-step`: a step that is the agent's
 * - `fill.interrupted`: the agent stopped the fill or edited the page
 * - `lookup.differs`: a looked-up value isn't the intake's (VIN); `action.unverified`: a button
 *   clicked with no sign it worked (Recalculate with no premium)
 * - `address.no-suggestion`: no address suggestion to pick; `widget.unavailable`: a list's search
 *   box or remove button isn't there; `widget.unsupported`: no page code for the control
 * - `kit.exception`: the kit threw (its message is the reason): a defect, not a refusal;
 *   `kit.uncoded`: a failure that came back without a code (a write path that names none: the
 *   source test should have caught it)
 * @typedef {'option.no-match' | 'option.ambiguous' | 'answer.not-kept' | 'answer.refused' | 'answer.cleared' | 'answer.too-long' | 'answer.invalid' | 'answer.changed' | 'answer.agent-edited' | 'field.read-only' | 'field.vanished' | 'field.missing' | 'field.changed' | 'page.unsettled' | 'page.changed' | 'page.stop-step' | 'fill.interrupted' | 'lookup.differs' | 'action.unverified' | 'address.no-suggestion' | 'widget.unavailable' | 'widget.unsupported' | 'kit.exception' | 'kit.uncoded'} FailCode
 */

/**
 * What writing one answer did (src/kit/apply.js apply, a driver's or page code's write): `shown`, what
 * the field shows; on failure its `code` (FailCode) and `reason`, and a list's `options` without the
 * answer.
 * A driver can verify the live element after the page settles and return a rejection.
 * @typedef {{ ok: boolean, shown?: string | null, code?: FailCode, reason?: string, options?: string[],
 *   verify?: (el: HTMLElement) => { code: FailCode, reason: string } | null }} WriteResult
 */

/**
 * One question in a fill report: its field, the plan step that answered it (when one did), and
 * what happened. Which keys are set depends on the list it is in.
 * @typedef {object} FillItem
 * @property {number | null} [stepId]
 * @property {boolean} [edited]  filled: its plan step's answer read a value the agent corrected in the panel
 * @property {string | null} [label]  the question as the page shows it
 * @property {string | null} [path]
 * @property {string} [name]
 * @property {string | null} key  the field key (src/content/field-key.js)
 * @property {string | null} [q]
 * @property {string | null} [controlKind]  select, radio, checkbox, text
 * @property {string} [how]  how its field was found
 * @property {boolean} [standard]
 * @property {boolean} [manualOnly]
 * @property {string | null} [source]
 * @property {boolean} [review]
 * @property {boolean} [otherStep]
 * @property {string} [note]  why it is the agent's
 * @property {string | null} [action]  a markable helper's reminder: the helper's id as the fill tracks it (scoped: `vehicleTile:0`), for the tab's done actions
 * @property {string} [reason]  why it failed, for people
 * @property {FailCode} [code]  failed: why, as a code (FailCode)
 * @property {string} [shown]  what the page shows (a choice's text)
 * @property {string} [said]
 * @property {'prefix' | 'contains'} [matched]  filled or check: its option was matched only by a fallback, the one beginning with the answer's words or having them (none reading exactly so), so it is also a check item (apply.js looseMatch)
 * @property {boolean} [differs]
 * @property {boolean} [reviewOnly]
 * @property {boolean} [required]
 * @property {string | null} [ref]
 * @property {string[]} [options]  describe(): the field's choices
 * @property {string | null} [section]
 * @property {string | null} [current]
 * @property {number} [order]  its place on the page
 * @property {string} [unit]
 * @property {object} [timing]
 * @property {'group' | 'section' | 'hidden' | 'answer'} [offPage]  set as the fill ends (reconcile) on an item whose field isn't on screen but which stays: read while another group of units was shown, in a coverage section the page closes, in the page but not shown (a collapsed card), or about the fill's own answer whose field the page took away (`vanished`)
 * @property {boolean} [vanished]  failed: the page took the field away on the fill's answer (a summary in its place)
 * @property {string} [now]  filled or kept: what its field shows as the fill ends (reconcile; the panel shows this, not `shown`)
 * @property {'you' | 'page'} [changed]  filled: the field no longer holds the fill's answer as the fill ends, the agent's change or the page's
 * @property {boolean} [gone]  filled or kept: its field isn't on the page as the fill ends (no row in the panel)
 * @property {Resolution} [resolution]  set as the fill returns (pagekit resolveItems), from its list and the fields above; the panel's own items (src/units.js unitMissingItem) carry one too
 */

/**
 * What a button waits for (FillReport `blocked`): a question's answer (`path`, or `set` once any
 * answer), one of several (`any`), another button, a visit to one of these pages, or words to show.
 * @typedef {object} FillWait
 * @property {string} [path]
 * @property {boolean} [set]
 * @property {string[]} [any]
 * @property {string} [action]
 * @property {string[]} [pages]
 * @property {string} [say]
 */

/**
 * The trace of a helper that rates the answers (GEICO's Recalculate, W43-44): how it was pressed,
 * when the premium showed, the page's requests and each choice it kept, in ms after the click.
 * @typedef {object} RecalcTrace
 * @property {string} action
 * @property {number} ms
 * @property {'page' | 'late' | 'kit' | null} press  from the page's own world, there without the browser's event, or a script's click
 * @property {number | null} premiumMs
 * @property {([number, number] | [number, number, 1])[]} requests  [start, end], and 1 for a request on the page's steady beat (pagekit isBeat), which no wait counts
 * @property {{ label: string, key: string | null, shown: string, agents: boolean, seen: [number, string][], putBack: boolean }[]} answers
 */

/**
 * One event of a fill's timeline (src/kit/trace.js traceTail), value free: the kit's waits, presses
 * and answers, carried by a fill that halted or failed an answer and logged (redacted, the key
 * salted) on its fill_run and on a fill_error.
 * @typedef {object} TimelineEvent
 * @property {string} what  'wait', 'press', 'answer' or 'run'
 * @property {number} at  ms after the fill's first event
 * @property {string | null} [why]  a wait's reason (answer, continue, …)
 * @property {number} [ms]  a wait's or an answer's time
 * @property {string} [ended]  how a wait ended: quiet, limit or stopped
 * @property {string[]} [held]  what held a wait at its limit (busy, changing, requests)
 * @property {string} [button]  a press's button text
 * @property {string} [how]  a press's way: page or kit
 * @property {string | null} [key]  an answer's field key
 * @property {string} [label]  an answer's question
 * @property {string | null} [kind]  an answer's step kind
 * @property {boolean} [ok]  whether the answer held
 * @property {boolean} [on]  a run's start (true) or end
 */

/**
 * The premium a carrier page quotes, as readPremium (src/premium.js) reads it: amounts, term and
 * payments only, never client details. Returned on FillReport.premium and logged as quote_premium.
 * @typedef {object} PremiumReading
 * @property {number} total
 * @property {number | null} termMonths
 * @property {number | null} dueToday
 * @property {number | null} payments
 * @property {number | null} payment
 */

/**
 * What the page kit's fill returns, one per frame (the side panel's `frames`).
 * @typedef {object} FillReport
 * @property {string} frame  the frame's origin and path
 * @property {number} fields
 * @property {number} rounds
 * @property {FillItem[]} filled
 * @property {FillItem[]} noData  left for the agent
 * @property {FillItem[]} kept  already on the page
 * @property {FillItem[]} failed
 * @property {FillItem[]} leftRequired
 * @property {FillItem[]} unknown  unfamiliar questions
 * @property {FillItem[]} checks
 * @property {{ label: string | null, key: string | null, name: string, field: string | null }[]} reworded
 * @property {{ label: string | null, key: string | null, name: string, field: string | null, now: string | null }[]} renamed
 * @property {{ id: string, text: string, alreadyShown?: boolean }[]} actions  buttons clicked, or found done
 * @property {{ id: string, why: string, waits?: FillWait[], text?: string }[]} blocked  buttons not clicked yet, and why
 * @property {string[]} protectedKeys
 * @property {string[]} invalidatedActions
 * @property {boolean} halted
 * @property {boolean} [stopUnanswered]  a retried frame did not return its report after Stop
 * @property {string} [reason]  why it halted
 * @property {boolean} [outOfTime]  it halted because its time in all (`budgetMs`) was spent
 * @property {string} [crashed]  something the fill read or drove threw once it had begun: the error; halted, unless the page had moved on
 * @property {string[]} [blockers]  what holds Continue
 * @property {{ list: UnitList, id: string } | null} unitForm
 * @property {{ list: UnitList, id: string } | null} unitHeld
 * @property {{ list: UnitList, index: number }} [unitNamed]
 * @property {boolean} [unitMismatch]
 * @property {boolean} stepUnread
 * @property {string | null} [stepKey]
 * @property {string} [stopStep]
 * @property {string} [pageMoved]
 * @property {string} [navigatedTo]
 * @property {string} [navigatedStep]  known destination heading after a same-address redraw
 * @property {boolean} [pageChanged]
 * @property {number} [hiddenMs]  how long the page was hidden while it filled (pagekit tracedFill), only when it was
 * @property {FillRunWaits} [waits]  this frame's waits by what they were for (adapter.js settle, tallied by pagekit tracedFill), only when it waited
 * @property {[string, string][]} [labels]  field key, question text
 * @property {[string, string[]][]} [choices]  field key, a combo's options
 * @property {{ label: string | null, key: string | null }[]} [skipped]
 * @property {string} [advanced]  the Continue it pressed
 * @property {string} [continueRefused]  the Continue it pressed that the page refused, staying where it was (server-backed pages)
 * @property {number} [repeatsHeld]  the agent's clicks on a Continue not passed to the page while the fill's own was under way (server-backed pages)
 * @property {string} [advanceKey]
 * @property {'busy' | 'none'} [advanceDue]
 * @property {AmbiguousContinue} [ambiguousContinue]  more than one separate button read as the Continue just pressed (log only: the press is unchanged), counts and flags
 * @property {boolean} [unlisted]  done, but not a page or step the carrier's `advance` lists (`pages`, `steps`): Continue is the agent's
 * @property {'check' | 'changed'} [held]
 * @property {boolean} [agentPressed]
 * @property {string[]} [paged]  the unit group buttons the fill pressed, in order (`pager`)
 * @property {boolean} [covered]
 * @property {string[]} [coveredHelpers]
 * @property {boolean} [documentPending]
 * @property {string} [openDocumentAction]  helper waiting for the panel to open its link
 * @property {string} [openDocumentUrl]  in-memory only (never logged or persisted): same-origin
 *   `target="_blank"` proposal/document URL returned for the side panel to open via `chrome.tabs.create`
 * @property {boolean} [notDrawn]
 * @property {any} [signatureBefore]
 * @property {RecalcTrace} [recalcTrace]
 * @property {PremiumReading} [premium]  the current premium the fill saw on a premium page (src/premium.js readPremium), before leaving it or as the fill ended
 * @property {{ ms: number, reads: number, dropped: number, gone: number, retried: number }} [reconcile]  the report made to agree with the page as the fill ended (pagekit reconcile), on a fill that ended on its page: its time in ms, the page reads since the rounds ended (1: the end's own read), the items dropped as gone from the page, the answers whose field is gone, and the failed choices given again against options the page redrew
 * @property {TimelineEvent[]} [timeline]  the fill's last waits, presses and answers (src/kit/trace.js traceTail), on a fill that halted or failed an answer
 */

// ---------------------------------------------------------------------------------------------
// Usage events (src/usage.js). The panel's logger (sidepanel/usage-log.js) adds the time, version
// and copy to each.

/**
 * @typedef {object} IntakeSummary  intakeSummary: what kind of intake, without the client
 * @property {string} intakeId
 * @property {string} formVersion
 * @property {number} answers
 * @property {string | null} state
 * @property {string | null} businessClass
 * @property {string[]} vehicleTypes
 * @property {{ drivers: number, vehicles: number, trailers: number }} counts
 * @property {string[]} coverages
 * @property {{ code: string, path: string, level: 'check' | 'info' }[]} warnings
 */

/**
 * @typedef {object} IntakeProfileEvent  intakeProfile: the business without names or numbers
 * @property {'intake_profile'} type
 * @property {object} business
 * @property {object} operations
 * @property {object[]} vehicles
 * @property {object[]} trailers
 * @property {object} trailerInfo
 * @property {object[]} drivers
 * @property {object} coverage
 * @property {object[]} priorInsurance
 * @property {boolean | null} hasClaims
 */

/**
 * @typedef {object} CheckDismissedEvent
 * @property {'check_dismissed'} type
 * @property {string | null} q
 * @property {string | null} key
 * @property {string} label
 * @property {string | null} mark
 */

/**
 * @typedef {object} AgentSettingsEvent
 * @property {'agent_settings'} type
 * @property {string} [reason]  intake, opened or changed
 * @property {string} [changed]
 * @property {{ autoFollowUps: boolean, autoAdvance: boolean, autoPages: boolean, overwrite: boolean, aiOn: boolean, aiAuto: boolean, aiNames: boolean, aiKey: boolean, uploads: 'off' | 'central' | 'other' }} values
 */

/**
 * @typedef {object} ClientErrorEvent
 * @property {'client_error'} type
 * @property {string} [where]  panel, recorder, or plan (a carrier rule that threw while a plan was built)
 * @property {string} error
 * @property {string[]} [stack]
 * @property {string} [concept]  where 'plan': the rule's concept
 * @property {string} [q]  where 'plan': the rule's question id
 */

/**
 * @typedef {object} FieldChangeEvent  fieldChangeEvent: one change the page recorder saw
 * @property {'field_change'} type
 * @property {string | null} q
 * @property {string | null} key
 * @property {string} label
 * @property {string} kind
 * @property {'agent' | 'page'} by
 * @property {string | null} autofilled  the record path the fill answered it from
 * @property {string} [step]
 * @property {'entered' | 'cleared' | 'edited'} [change]  a text box
 * @property {string[]} [matchesIntake]
 * @property {string | null} [from]  a choice
 * @property {string | null} [to]
 * @property {string} [vsAutofill]
 */

/**
 * @typedef {object} FillRunEvent  fillEvents: one fill run's totals
 * @property {'fill_run'} type
 * @property {string} carrier
 * @property {string} page
 * @property {string} view
 * @property {boolean} overwrite
 * @property {boolean | string} auto
 * @property {number} ms
 * @property {string} [run]
 * @property {string} [rules]
 * @property {object} [settings]
 * @property {string} [step]
 * @property {boolean} [background]  the panel filled the quote tab while the agent was on another tab
 * @property {number} [hiddenMs]  how long the quote tab's page was hidden during the fill, only when it was
 * @property {FillRunWaits} [waits]  the fill's waits by what they were for, summed over its frames (src/usage.js waitSummary), only when it waited
 * @property {boolean} [retried]  the second click of a Continue whose page stayed unchanged for about 6 s (watchNextStep)
 * @property {AmbiguousContinue} [ambiguousContinue]  the Continue pressed had another separate button reading as Continue (pagekit advanceAmbiguity), only when it did
 * @property {number} fields
 * @property {number} rounds
 * @property {number} filled
 * @property {number} kept
 * @property {number} noData
 * @property {number} failed
 * @property {number} leftRequired
 * @property {number} unknown
 * @property {string[]} clicked
 * @property {number} blockers
 * @property {string[]} blockerList
 * @property {string | null} advanced
 * @property {boolean} pageChanged
 * @property {number} reworded
 * @property {{ name: string, field: string | null, now: string | null }[]} renamed
 * @property {TimelineEvent[]} [timeline]  a fill that halted or failed an answer: its last waits, presses and answers (loggedTimeline)
 */

/**
 * @typedef {object} FillFieldEvent  fillEvents: one question of a fill run
 * @property {'fill_field'} type
 * @property {string} carrier
 * @property {string} page
 * @property {string} view
 * @property {string} [run]
 * @property {string} [step]
 * @property {'filled' | 'failed' | 'noData' | 'kept' | 'leftRequired' | 'unfamiliar'} result
 * @property {string | null} q
 * @property {string | null} key
 * @property {string} label
 * @property {string | null} path
 * @property {string | null} controlKind
 * @property {string} [how]
 * @property {string} [concept]  the plan step's rule concept (`driver.dob`), when it has one
 * @property {string} [tni]  the TNI rulebook entry the step's rule names
 * @property {string} [source]
 * @property {true} [standard]
 * @property {true} [manualOnly]
 * @property {true} [review]
 * @property {true} [edited]  the answer read a value the agent set or corrected in the panel
 * @property {string} [shown]
 * @property {FailCode} [code]  failed: why, as a code (FailCode)
 * @property {string} [reason]
 * @property {string[]} [options]
 * @property {object} [timing]
 */

/**
 * @typedef {object} RecalcLayoutEvent  fillEvents: a RecalcTrace, as a page layout
 * @property {'page_layout'} type
 * @property {string} carrier
 * @property {string} page
 * @property {string} view
 * @property {string} [step]
 * @property {'recalculate'} reason
 * @property {{ action: string | null, ms: number | null, press: 'page' | 'late' | 'kit' | null, premiumMs: number | null, requests: ([number, number] | [number, number, 1])[] }} context
 * @property {{ label: string, key: string | null, selected: string, agents: boolean, seen: [number, string][], putBack: boolean }[]} fields
 */

/**
 * @typedef {object} AiSuggestEvent  sidepanel.js runAssist: one Luna page review (counts only)
 * @property {'ai_suggest'} type
 * @property {string} model
 * @property {string} carrier
 * @property {string} [page]
 * @property {number} items  questions sent
 * @property {number} blocked  questions kept from Luna (never-list, manual-only)
 * @property {number} [ms]  time the review took
 * @property {number} [suggested]
 * @property {number} [autoOk]  answers allowed as automatic picks
 * @property {number} [leave]  questions left to the agent; the leave* counts below say why
 * @property {number} [leaveMissing]  Luna said information is missing
 * @property {number} [leaveConflict]  Luna saw conflicting facts
 * @property {number} [leaveChose]  Luna left it without either
 * @property {number} [leaveNoSource]  it answered but cited nothing usable
 * @property {number} [leaveUnverified]  the evidence check refused its answer
 * @property {number} [leaveTooLarge]  too large for one request even alone: not asked
 * @property {string} [promptHash]  the instructions and rules it got (src/ai/luna.js promptHash)
 * @property {number} [tokensIn]
 * @property {number} [tokensOut]
 * @property {number} [modelCalls]
 * @property {number} [reasoningTokens]
 * @property {number} [cachedTokens]
 * @property {number} [cacheWriteTokens]
 * @property {string} [error]
 */

/**
 * @typedef {object} AiLeaveEvent  sidepanel.js runAssist: one question Luna left (audit 2026-11-07, AI-07)
 * @property {'ai_leave'} type
 * @property {string} carrier
 * @property {string} [page]
 * @property {string | null} q  the question's code, when it has one
 * @property {string} label  redacted
 * @property {string} [controlKind]
 * @property {'restricted' | 'missing' | 'conflict' | 'chose' | 'noSource' | 'unverified' | 'tooLarge' | 'lowConfidence' | null} leaveWhy
 * @property {string | null} intakePath  the intake field the question maps to, if any
 */

/**
 * @typedef {object} AiAuditEvent  src/usage.js aiAuditEvent: whole-quote Semantic Guardian audit (counts, risk score and finding codes only, zero client values)
 * @property {'ai_audit'} type
 * @property {string} [carrier]
 * @property {string} [page]
 * @property {string} [view]
 * @property {string | null} model
 * @property {number} ms
 * @property {number} checked
 * @property {number} flagged
 * @property {number | null} riskScore  0-4 risk rubric score, or null
 * @property {number | null} riskConfidence  0-1 confidence, or null
 * @property {string[]} codes  finding codes (at most 40)
 * @property {number} tokensIn
 * @property {number} tokensOut
 * @property {number} modelCalls
 * @property {string} [error]  redacted error text, when the audit failed
 */

/**
 * @typedef {object} AiContextEvent  sidepanel.js runAssist: what one group of a page review sent Luna and got back, a live eval case (scripts/lib/ai-cases.mjs)
 * @property {'ai_context'} type
 * @property {string} carrier
 * @property {string} [page]
 * @property {string} [view]
 * @property {'luna' | 'decisions'} [engine]  which model call it was (none before decisionsCapture: luna)
 * @property {string} [model]
 * @property {string} [policy]
 * @property {string} [promptHash]
 * @property {object | null} request  the questions (`fields`: label, options by id) and what the model saw (Luna: `sources`; Decisions: `state`), redacted, the rulebook's own rules by id only; null when too large
 * @property {Record<string, {q: string | null, key: string | null}>} refs  each request field's question code and control key, to join the quote's changes
 * @property {object | null} answer  the model's pick per question as a request option ({decisions: {fN: {option, …}}}), redacted; null when the call failed
 * @property {object | null} check  for each question it picked, whether its check let the pick through ({decisions: {fN: {supported, gap}}}). On retained Luna groups, optional crossCheckReasons maps up to 50 field ids to notesConflict, unsupportedClientFact, lowSupport, invalidResult or verificationFailed.
 * @property {Record<string, boolean>} [crossCheck]  a Luna group's picks the Decisions cross-check judged: agreed or not
 * @property {string | null} error
 * @property {true} [truncated]  the request was left out to stay under the server's size limit
 */

/**
 * The events src/usage.js builds. The panel logs others of its own (sidepanel.js).
 * @typedef {IntakeProfileEvent | CheckDismissedEvent | AgentSettingsEvent | ClientErrorEvent | FieldChangeEvent | FillRunEvent | FillFieldEvent | RecalcLayoutEvent | AiAuditEvent} UsageEvent
 */

// ---------------------------------------------------------------------------------------------
// The developer recording (docs/developer-recording.md)

/**
 * One event of a recording's timeline: what src/content/trace.js saw in a frame, as the panel keeps
 * it (src/recording.js stampEvents), or a mark of the panel's own (`note`, `gap`).
 * @typedef {object} TraceEvent
 * @property {string} kind  page, step, pointer, click, key, input, change, focus, blur, scroll, visible, resize; the page's own:
 *   burst, request, load; the extension's fill as it says (pagekit kitTrace): kit; the panel's: fill, note, gap, panel, usage, moment, and luna (one Luna call)
 * @property {boolean} [on]  a fill starting (true) or ending (fill)
 * @property {string} [run]  fill, as it ends: the fill run's id, the usage log's fill_run and fill_field `run`
 * @property {UsageEvent} [event]  usage: an event the usage log logged while the recording ran, as logged (redacted)
 * @property {string | null} [layout]  moment: the page layout it took, by its name in the zip (`layouts/0001.json`); null when it couldn't
 * @property {number} [fields]  moment: how many questions that layout holds
 * @property {string} [note]  moment taken for a note: the note's words
 * @property {string} [capture]  note for an Alt+Shift+C capture taken while recording: the capture's file name
 * @property {string | null} [error]  moment that couldn't take its layout: the error's name; luna: why the call failed
 * @property {boolean} [away]  panel: the panel follows another tab than the recorded one (true), or is back on it
 * @property {number | null} [followed]  panel: the tab the panel follows (a tab number)
 * @property {number} [recorded]  panel: the recorded tab (a tab number)
 * @property {true} [closed]  panel: the recorded tab was closed, which ends the recording
 * @property {number} t  wall-clock ms when it happened, on the page's own clock (a fraction kept)
 * @property {number} [seq]  the frame's counter: the order of two events in one millisecond
 * @property {number} [frame]  the frame it came from (0: the top frame)
 * @property {true} [filling]  a fill was under way when it happened (by its own time, from the fills the panel notes)
 * @property {boolean} [trusted]  the browser's isTrusted: a person's action, not a script's
 * @property {number | null} [gestureMs]  ms since the last trusted gesture on that control (input, change)
 * @property {{ key: string | null, q?: string | null, kind?: string | null, label: string, rect?: object | null }} [field]  the question, as the recorder names it (label
 *   redacted); a kit answer's has its key and label only
 * @property {{ text: string, rect: object | null }} [button]  the button, by its words (redacted)
 * @property {string | null} [value]  a choice's words after the change (redacted)
 * @property {number} [len]  a text box's length after the change; its text is never kept
 * @property {string} [key]  a named key (Enter, Tab, Space, arrows…); a typed character never
 * @property {boolean} [printable]  a key that types a character, which isn't kept
 * @property {string} [page]  the page as the usage log names it (page, step)
 * @property {string | null} [step]  the step on screen (null: none, or unreadable mid-redraw)
 * @property {string} [title]  the document's title (redacted)
 * @property {string} [text]  a note's words (redacted)
 * @property {number} [dropped]  events the trace couldn't keep while no panel took them (gap)
 * @property {number | null} [x]  pointer, click: where, in the viewport; scroll of the window: its position
 * @property {number | null} [y]  as x
 * @property {string[]} [mods]  key: the modifiers held (ctrl, alt, meta, shift)
 * @property {{ tag: string | null }} [other]  what a pointer, click or key was on when it was no question or button
 * @property {string} [path]  page, request: the URL's path, its ids as `:id` (as `page`), redacted
 * @property {boolean | number | null} [top]  page: from the top frame (true); scroll of an element: its offset
 * @property {string | null} [from]  page, step: the one before
 * @property {{ w: number | null, h: number | null, dpr: number | null }} [viewport]  page: the viewport (resize: as w, h, dpr)
 * @property {{ x: number | null, y: number | null }} [scroll]  page: the window's scroll
 * @property {number | null} [height]  scroll of the window: the page's height
 * @property {{ tag: string, id: string | null }} [el]  scroll of an element: which
 * @property {number | null} [left]  scroll of an element: its offset (with top)
 * @property {number | null} [w]  resize: the viewport's width
 * @property {number | null} [h]  resize: the viewport's height
 * @property {number | null} [dpr]  resize: devicePixelRatio
 * @property {string} [state]  visible: the document's visibilityState
 * @property {string | null} [why]  visible: pageshow or pagehide, when it came from one; kit wait: what for (answer, round, load, rated, continue, drawn, start, before-load; null: another)
 * @property {number} [ms]  request: how long it took; kit wait: how long it waited; fill, in the report only: how long the fill ran (on its end)
 * @property {number} [end]  burst, request: wall-clock ms when it ended (`t` is when it began)
 * @property {number} [injectedAt]  page, the first of a document the trace is in from its load: wall-clock ms when the trace was put in
 *   (`t` is the document's navigation start)
 * @property {number | null} [response]  load: wall-clock ms when its server's answer ended (`t`: its navigation start)
 * @property {number | null} [ready]  load: wall-clock ms when it was ready (DOMContentLoaded ended); null while not yet
 * @property {number | null} [loaded]  load: wall-clock ms when it loaded (load ended); null while not yet
 * @property {number} [records]  burst: how many DOM mutation records it was
 * @property {{ key: string | null, kind: string | null, label: string }[]} [drawn]  burst: the questions it drew, at most 12 (labels redacted)
 * @property {number} [drawnCount]  burst: how many questions it drew in all
 * @property {number} [removed]  burst: how many questions it took away
 * @property {'fetch' | 'xhr'} [via]  request: how the page sent it
 * @property {number} [status]  request: the HTTP status its server answered (responseStatus; 0 when the browser doesn't
 *   say; none from a browser without it): 400 and up is a failed request in the report
 * @property {'run' | 'wait' | 'answer' | 'press' | 'fill' | 'pick' | 'ai'} [what]  fill (the panel's marker): what went in, as
 *   `fillingKind` said when it began (fill, pick, ai); kit: what the fill said. run: it started (`on`, its `steps`) or ended (`filled`, `halted`,
 *   `failed`, `leftRequired`, `blockers`, `unknown`); wait: a
 *   settle (`quietMs`, `maxMs`, `requests`, `start`, `ms`, `ended` quiet or limit, at the limit `settled` and what `held` it); answer: one answer
 *   (`field`, `stepKind`, `ok`, `start`, `applyMs`, the usage log's `timing`); press: a button it pressed (`button`, `how`: from the page's world or the kit's)
 * @property {number} [steps]  kit run, as it starts: the plan's steps
 * @property {'fill' | 'ai' | 'agent'} [source]  fill (the panel's marker): whose the work is; kit run and answer: 'ai' or 'agent'
 *   for the kit's `answer` (an AI apply, the agent's own answer from the panel), none for a fill
 * @property {number} [filled]  kit run, as it ends: how many answers it filled
 * @property {boolean} [halted]  kit run, as it ends: whether it halted
 * @property {number} [start]  kit wait, answer: wall-clock ms when it began (`t` is when it was said, at its end)
 * @property {number} [quietMs]  kit wait: the quiet it waited for
 * @property {number} [maxMs]  kit wait: its limit
 * @property {boolean} [requests]  kit wait: whether it waited for the page's requests too
 * @property {'quiet' | 'limit' | 'stopped'} [ended]  kit wait: the page was quiet, the limit came first, or the agent stopped the fill while it waited
 * @property {boolean} [settled]  kit wait at its limit: the page itself was settled (only components undefined held it)
 * @property {{ busy: boolean, changing: boolean, requests: boolean }} [held]  kit wait at its limit: what still held it
 * @property {string | null} [stepKind]  kit answer: the plan step's kind
 * @property {boolean} [ok]  kit answer: the page kept it
 * @property {FailCode} [code]  kit answer not kept: why, as the fill report's code
 * @property {number} [failed]  kit run, as it ends: answers that failed
 * @property {number} [leftRequired]  kit run, as it ends: required questions left for the agent
 * @property {number} [blockers]  kit run, as it ends: what held Continue
 * @property {number} [unknown]  kit run, as it ends: questions no rule knows
 * @property {number} [applyMs]  kit answer: ms to give it, a list's wait for its options included
 * @property {{ ms: number, settleMs: number, ajax: number, revealed: number, removed: number, changed: number, batch?: boolean }} [timing]  kit answer: the usage log's fill_field timing
 * @property {'page' | 'kit' | 'navigate' | 'reload' | 'back_forward' | 'prerender' | 'agent' | 'follow-up' | 'looks-right' | 'continue' | null} [how]  kit press: clicked from the page's
 *   own world ('page'), or by the kit; load: how the document came (its navigation entry's type); fill, as it ends: how it was asked ('agent': Fill this
 *   page, 'page': as the page opened, 'follow-up', 'looks-right', 'continue')
 * @property {number} [slack]  kit wait, in the report only: the part after the page's last change or request
 * @property {number} [sinceAction]  burst, in the report only: ms since the last action before it
 * @property {'propose' | 'verify'} [call]  luna: the page review's first call or its evidence check (src/ai/luna.js `trace`)
 * @property {object | null} [request]  luna: the request's state as sent (fields with their options, sources; the intake as Luna got it), redacted again
 * @property {object | null} [answer]  luna: Luna's answer as it parsed (`decisions`), null when it gave none the contract accepts
 * @property {string | null} [model]  luna: the model that answered
 * @property {string | null} [outcome]  luna: the response's status as the provider said it (completed, incomplete…)
 * @property {number | null} [tokensIn]  luna: the call's input tokens
 * @property {number | null} [tokensOut]  luna: its output tokens
 */

/**
 * A recording's recording.json.
 * @typedef {object} RecordingManifest
 * @property {'tni-rater-autofill'} tool
 * @property {'recording'} kind
 * @property {number} version  the format's version
 * @property {string} id  <carrier>-<scenario>-<yyyymmdd-hhmm>-<4 hex>
 * @property {string} carrier
 * @property {string} scenario  as typed in the panel's Scenario box (redacted)
 * @property {string} started  ISO time
 * @property {string | null} ended  ISO time; null while recording, or for one cut short
 * @property {{ version: string, channel: string, commit: string | null }} build
 * @property {string | null} intake  the intake's fingerprint (no client data)
 * @property {boolean} test  marked as a test run, not a client
 * @property {number} events  how many events were kept
 * @property {number} dropped  how many the trace couldn't keep
 * @property {string | null} [session]  the usage session's id, to join the usage log's events (version 2 on)
 * @property {string | null} [rules]  the rule files' fingerprint (rulesHash in scripts/lib/rules-fingerprint.mjs, built into the package), null until the panel has read it
 * @property {string | null} [defaultsHash]  the agent's own defaults' fingerprint; null: TNI's
 * @property {{ autoAdvance: boolean, autoFollowUps: boolean, autoPages: boolean, checkBeforeContinue?: boolean } | null} [settings]  the filling switches as the recording began (an older recording may lack checkBeforeContinue)
 * @property {string | null} [platform]  the browser's platform (Windows, macOS…)
 * @property {{ trace: number | null, recorder: number | null }} [versions]  the trace's and recorder's versions, as the trace's first batch says them
 */

// ---------------------------------------------------------------------------------------------
// A carrier's page adapter (src/content/carriers/<carrier>.js), injected before the fill engine

/**
 * What the fill engine (pagekit.js) hands an adapter's `create`: its own helpers, so the adapter
 * matches options, words its misses and waits the way the engine does.
 * @typedef {object} PageAdapterKit
 * @property {(s: any) => string} oneLine  one line of text, spaces squashed
 * @property {(ms: number) => Promise<void>} sleep  ends early once the running fill stops (halted)
 * @property {() => boolean} [halted]  the running fill stopped (the agent's Stop, or their edit): a wait ends, and nothing more is written
 * @property {() => { ok: false, code?: FailCode, reason: string }} [interrupted]  the result of an answer the fill stopped during, nothing written
 * @property {(options: any[], step: FieldStep) => any} matchOption  the option a step's answer picks, or null
 * @property {(step: FieldStep, options: any[]) => { ok: false, code?: FailCode, reason: string, options?: string[] }} noMatch  the result for an answer none of the options takes
 * @property {(step: FieldStep, control: any) => string} textFor  the text a step types into a field
 * @property {(options: any[]) => boolean} hasOptions  a list offers a real choice, not only its placeholder
 * @property {(el: Element) => string | null} labelFor  a field's label as the page shows it
 */

/**
 * The registered adapter (globalThis.__raterAdapter): its `shared` part, which field-key.js, the usage
 * recorder and the kit read in whichever world each runs, and `create`, the kit's own hooks.
 * @typedef {object} PageAdapterSource
 * @property {string} carrier
 * @property {PageAdapterShared} [shared]
 * @property {(kit: PageAdapterKit) => Partial<PageAdapter>} [create]
 */

/**
 * What field-key.js, the recorder and the kit all read: plain DOM, no page script (the recorder runs
 * in the extension's world, which can't reach a page's ExtJS).
 * @typedef {object} PageAdapterShared
 * @property {PageAdapterSelectors} [selectors]
 * @property {(loc: Location) => string | null} [page]  the page's name, where the carrier names its pages itself (Progressive's ?pageName=)
 * @property {() => string | null | undefined} [step]  the step on screen, where the carrier marks it itself in the page (Progressive Personal Auto's navigation bar, aria-current): its name, undefined where this document draws no step navigation (another frame, a page outside the quote), or null while it draws one with no step marked
 * @property {string[]} [changeAttributes]
 * @property {string | null} [components]
 * @property {(why: string | null) => number | null} [settleMaxMs]  minimum settle() timeout ceiling in ms for a wait kind (`answer`, `round`, `list`), or null to keep the caller's ceiling
 * @property {PageAdapterKeys} [keys]  how its fields are named and keyed (field-key.js)
 * @property {(el: Element) => string} [caption]  a question's caption as the page draws it (Progressive's c_<id> label), for the recorder
 * @property {(el: Element) => boolean} [combo]  a dropdown drawn as a text box (an ExtJS combo), for the recorder
 * @property {(el: Element) => boolean} [date]  a carrier date picker drawn as a text box, for the recorder
 */

/**
 * How a carrier names its fields, for field-key.js. Keys are saved with the agent's corrections: a
 * change here must keep every key a field had.
 * @typedef {object} PageAdapterKeys
 * @property {(el: Element) => string | null} [ref]  the field's data-model name (Progressive's fieldref, GEICO's Id_<Name>_<n> name)
 * @property {(el: Element) => string | null} [row]  a repeated question's row on its page (Progressive's Rates)
 * @property {(el: Element) => string | null} [question]  the page's own question id (Duck Creek's), for the recorder
 * @property {(el: Element) => string | null} [special]  a key of its own for a field with no name (GEICO's coverage lists)
 * @property {(el: Element) => string | null} [rowName]  a row's key for a box repeated per row under one name (AmWINS)
 * @property {(el: Element) => string | null} [dataName]  the name its element names carry, for labels (GEICO)
 */

/**
 * One carrier's page code as the kit uses it: its `shared` part and the hooks `create` returns. A
 * widget is whatever `widget(el)` returns for a field (Progressive's ExtJS component); the
 * engine only hands it back. Every hook is optional: the engine's default is a plain HTML form's
 * (pagekit.js NO_ADAPTER).
 * @typedef {object} PageAdapter
 * @property {(el: Element) => any} widget  the field's widget, or null
 * @property {(widget: any) => any} radioGroup  a radio's group widget, or null
 * @property {(group: any) => string} groupKey  one key per radio group widget
 * @property {(widget: any) => { text: string, value: any }[] | null} choices  a widget that holds a list of choices: its options (it is then a select)
 * @property {(widget: any, kind: string, el?: Element) => string | null} label  the question's words, from the widget
 * @property {(widget: any) => string} optionText  a radio option's words, from its widget
 * @property {(widget: any, el: Element) => string | null} question  the page's own question id (logged; never how a rule finds a field)
 * @property {(widget: any, el: Element) => string | null} row  the row of a repeating question (one per vehicle on Progressive's Rates)
 * @property {() => Map<string, string | null> | null} rowIds  row id -> normalized unit identifier (Progressive CoveragesRates RiskInput.VIN display divs)
 * @property {(widget: any, el?: Element) => boolean} required
 * @property {(widget: any, el: Element) => any} value  the widget's value
 * @property {(widget: any) => string | null} shown  the text a list widget shows
 * @property {(widget: any, el: Element, isPlaceholder: (text: string) => boolean) => boolean} holds  a list widget holds an answer
 * @property {(widget: any) => boolean} invalid  the widget says its answer is wrong
 * @property {(option: any) => any} groupOf  a radio option's group widget, for its validity
 * @property {(widget: any, text: string) => void} setText  an address typed into a widget's box
 * @property {(widget: any, text: string) => void} changed  after the typing events: the widget's own change
 * @property {(step: FieldStep, control: any) => Promise<WriteResult>} apply  puts an answer into a widget's field
 * @property {(widget: any, el: Element) => void} reselect  picks a widget's answer again (a nudge that makes the page show what follows it)
 * @property {(widget: any) => Element | null} highlight  the element to mark for a widget's field
 * @property {(widget: any) => string | null} typeName  the widget's type, for captures
 * @property {() => boolean} busy  the page is waiting on its server
 * @property {PageAdapterSelectors} selectors  the carrier's own elements, by role, added to the engine's own selectors
 * @property {string[]} changeAttributes  attributes whose change is the page changing (GEICO's radio group `active-index`), besides `checked`
 * @property {(loc: Location) => string | null} page  the page's name, where the carrier names its pages itself (Progressive's ?pageName=); null for the path or #/route
 * @property {(() => string | null | undefined) | undefined} [step]  the step on screen, where the carrier marks it itself in the page (Progressive Personal Auto's navigation bar, aria-current): its name, undefined where this document draws no step navigation (another frame, a page outside the quote), or null while it draws one with no step marked
 * @property {(page: string, step: FieldStep) => string[]} rearm  the helpers (action ids) an answer on this page makes due again (Progressive's Rates: Recalculate and Print)
 * @property {() => boolean} serverBacked  the page sends its server each answer: a fill waits between answers
 * @property {(fn: () => void) => void} onRequest  count the page's requests (per-answer timing)
 * @property {(fn: () => void) => void} offRequest
 * @property {(list: Element) => { label: string, fixed: boolean } | null} listOwner  the question an open list belongs to
 * @property {(controls: any[]) => any[]} [order]  reorders collected controls before cursor matching and answering (Progressive Personal Auto's side-by-side vehicle/driver columns: fill left-to-right column by column instead of row-first DOM order)
 * @property {string | null} components  the tag prefix of the carrier's own web components (GEICO's gds-): a fill waits for those the page hasn't defined yet
 * @property {(why: string | null) => number | null} settleMaxMs  minimum settle() timeout ceiling in ms for a wait kind (`answer`, `round`, `list`), or null to keep the caller's ceiling
 */

/**
 * A carrier's own elements by what they are, each a list of selectors (pagekit.js withAdapter).
 * @typedef {object} PageAdapterSelectors
 * @property {string[]} [busy]  spinners and masks while the page works
 * @property {string[]} [buttons]  buttons the page draws as other elements (ExtJS's .x-btn)
 * @property {string[]} [agentPress]  what the agent presses to move on, besides buttons (GEICO's <gds-button> host)
 * @property {string[]} [disabled]  a disabled button's marks
 * @property {string[]} [options]  a list's items (ExtJS's bound list items)
 * @property {string[]} [lists]  open lists (ExtJS's bound lists)
 * @property {string[]} [suggestions]  an address box's suggestions (GEICO's)
 * @property {string[]} [errors]  validation messages
 * @property {string[]} [tooltips]  tooltips whose words are never a question's (by tag name too)
 * @property {string[]} [fieldWrap]  a field's box with its own buttons: a click there is on the field
 * @property {string[]} [stepBar]  the parts of a step progress bar (GEICO's)
 * @property {string[]} [stepLinks]  the step bar's links: never a helper or a Continue
 * @property {string[]} [otherStep]  a step's own section in a page that holds every step (AmWINS' .form-tab)
 * @property {string[]} [privateHeadings]  headings carrying client or entity names that sectionOf must skip
 */

// ---------------------------------------------------------------------------------------------
// Side panel state and store (sidepanel/panel/)

/**
 * The side panel's six Filling switches.
 * @typedef {object} PanelSwitches
 * @property {boolean} autoPages  Fill pages when they open
 * @property {boolean} autoFollowUps  Fill follow-up questions
 * @property {boolean} autoAdvance  Continue when the page is done
 * @property {boolean} checkBeforeContinue  Let me look first
 * @property {boolean} [overwrite]  Replace prefilled answers
 * @property {boolean} finishSound  Sound when the quote is done
 * @property {boolean} [turnSound]  Sound when it's your turn (on unless the agent turns it off)
 */

/**
 * One answer or item of the quote summary (sidepanel/panel/quote-summary.js): the question, what went
 * in (or what happened to it), where it came from (`source`: intake, derived, standard, own,
 * edited, ai, you, page, clicked, changed, marked, pending, open) as the summary says it, and a note
 * (why it was left for the agent, what the page shows now).
 * @typedef {object} QuoteSummaryRow
 * @property {string} label
 * @property {string} value
 * @property {string} source
 * @property {string} sourceSaid
 * @property {string | null} note
 * @property {string} [carrier]  the carrier tab it is on, in the summary's lists
 * @property {string} [page]  its page's title, in the summary's lists
 */

/**
 * The quote summary (quote-summary.js quoteSummary): every page of the quote per carrier tab with
 * its answers and their sources, then the agent's overrides, the AI's decisions and the items marked
 * done without an answer. Shown read-only in the panel, saved as HTML to Downloads.
 * @typedef {object} QuoteSummary
 * @property {{ name: string, fileName: string | null, state: string | null }} client
 * @property {string} at  when it was made, ISO
 * @property {string} version  the extension's version
 * @property {{ id: string, name: string, tabId: number, practice: boolean, pages: { title: string, at: string, said: string | null, counts: { source: string, sourceSaid: string, n: number }[], rows: QuoteSummaryRow[] }[] }[]} carriers
 * @property {{ kind: string, carrier: string | null, page: string | null, label: string, value: string, said: string }[]} overrides
 * @property {QuoteSummaryRow[]} ai
 * @property {QuoteSummaryRow[]} marked
 * @property {number} open  items still left for the agent
 * @property {number} answers  answers in (not counting items open, marked or waiting for approval)
 */

/**
 * The side panel state shape managed by panelStore in state-store.js.
 * @typedef {object} PanelState
 * @property {any} [intake]
 * @property {any} [recording]
 * @property {ActiveUnits} [active]
 * @property {any} [tab]
 * @property {string | null} [checksCarrier]
 * @property {Map<number, { carrier?: any, code?: string, session?: string | null, dismissed?: string | null }>} [quoteStates]  `dismissed`: "<intake id>|<code>" once the agent said the picked state is right (coordinator.js dismissState)
 * @property {Map<string, { path?: string | null, shown?: string | null, standard?: boolean, own?: boolean, page?: string | null, step?: string | null, label?: string | null, carrier?: string | null }>} [filled]
 * @property {Map<string, string>} [labels]
 * @property {Map<string, Set<string>>} [choices]
 * @property {Set<string>} [autoPages]
 * @property {Set<string>} [doneSteps]
 * @property {Set<string>} [advanceRetried]
 * @property {string | null} [assistPage]
 * @property {any} [notesAsking]
 * @property {any} [notesRetry]
 * @property {any} [namesAsking]  the intake whose drivers' first names the AI assistant is reading now (assistant.js
 *   reviewDriverGender); `any` as `intake` is. Not in the initial state, unlike `notesAsking` (core.js)
 * @property {any} [namesRetry]  that intake again, when the AI settings changed (aiActs) or a driver's first name was edited
 *   (record.js) meanwhile: read again once that reading ends. Not in the initial state either
 * @property {Map<number, TabSession>} [tabSessions]  each other quote tab's own maps, kept while the panel is on another tab (tab.js refreshTab)
 * @property {Map<string, Set<string>>} [agentKeys]
 * @property {Map<string, number>} [agentKeysEpochs]
 * @property {boolean} [filling]
 * @property {'fill' | 'pick' | 'ai' | null} [fillingKind]  what goes in while `filling`: a fill, the agent's pick from a row, an AI answer
 * @property {any} [autoTimer]
 * @property {any} [autoDrawn]
 * @property {boolean} [autoPending]
 * @property {boolean} [autoPaused]
 * @property {boolean} [unreadRetried]
 * @property {any} [triedAgain]
 * @property {{ tabId: number, page: string, step?: string } | null} [pagePending]  a page or known same-address step to fill when the running fill ends (runPendingPage)
 * @property {any} [drawPending]
 * @property {Map<string, any>} [lastLayouts]
 * @property {Map<string, any>} [lastRuns]
 * @property {Promise<any>} [layoutChain]
 * @property {any} [layoutTimer]
 * @property {any} [layoutPending]
 * @property {number} [intakeRevision]
 * @property {number} [layoutGeneration]
 * @property {boolean} [layoutHold]
 * @property {Set<number>} [layoutReadyTabs]
 * @property {Set<number>} [layoutNewTabs]
 * @property {Map<number, number>} [viewTabs]
 * @property {Map<number, string>} [portalTabs]  tabs a rater's logo or Open all raters opened (quote-owner.js openPortal) -> the page opened: nothing fills there by itself
 * @property {Map<number, string>} [tabUrls]  tab id -> its address as Chrome last said it (tab.js noteTabUrl), for the board of the client's raters
 * @property {import('./sidepanel/panel/rater-board.js').Board | null} [board]  the board of the client's raters (coordinator.js renderBoard)
 * @property {boolean} [boardOpen]  the board's rows shown, else its one-line summary
 * @property {any} [layoutLatest]
 * @property {number} [layoutErrors]
 * @property {Set<string>} [layoutErrorsLogged]
 * @property {Set<string>} [doneActions]
 * @property {{ vehicles: Record<string, number>, drivers: Record<string, number>, trailers: Record<string, number> }} [unitForms]
 * @property {{ step: string, list: string, id: string, held: boolean } | null} [unitShown]
 * @property {Set<string>} [visitedPages]
 * @property {number} [aiRun]
 * @property {Map<string, any>} [aiCache]
 * @property {number} [aiSettingsRun]
 * @property {Map<string, Promise<any>>} [aiAsking]
 * @property {boolean} [settingsOpen]
 * @property {string} [view]
 * @property {string} [filter]
 * @property {PanelSwitches} [switches]
 * @property {any} [ai]
 * @property {boolean} [keyFormOpen]
 * @property {any} [usageCard]
 * @property {string} [usageNote]
 * @property {{ n: number, seq: number, text: string, yes: string } | null} [usageAsk]
 * @property {any} [health]
 * @property {boolean | null} [testRun]
 * @property {boolean} [captureOff]
 * @property {string | null} [captureStatus]
 * @property {{ on: boolean, status: string | null, unfinished: any, pill?: string | null }} [devrec]  `pill`: the footer's line while a recording runs (dev-recording.js)
 * @property {boolean} [recordingLine]
 * @property {any} [steps]
 * @property {any} [dock]
 * @property {any} [feed]
 * @property {Record<string, any>} [cards]
 * @property {{ usage: any, window: any, storage?: any, whatsNew?: any, updateReady?: any }} [notes]
 * @property {any} [loadError]
 * @property {any[]} [siteTrack]
 * @property {any} [checks]
 * @property {boolean} [checksAll] true when the agent opened the full intake-checks list instead of one-at-a-time focus mode
 * @property {boolean} [allAnswers] true when the agent opened All answers instead of the grouped post-fill Review
 * @property {any} [allAnswersFor] report entry for which All answers was opened; another report returns to Review
 * @property {any[]} [pickers]
 * @property {string | null} [fileConfirm]
 * @property {any} [fileConfirmFrom]
 * @property {any} [fileQuestion]
 * @property {{ fileName: string, note: string | null } | null} [initialsAsk]  the initials question while a chosen PDF waits for them (askInitials), with a note when they were left empty
 * @property {any} [client]
 * @property {any} [clientNote]
 * @property {boolean} [newQuoteOff]
 * @property {any} [details]
 * @property {boolean} [resetting]
 * @property {any} [audio]
 * @property {boolean} [showEmpty]
 * @property {Set<string>} [detailsClosed]
 * @property {Set<string>} [detailsRevealed] blank sections opened individually in Client details
 * @property {boolean} [loadingPdf] reading a file chosen or dropped in the panel
 * @property {string} [detailsQuery] client details' filter box: fields whose label or section has it
 * @property {boolean} [detailsEditedOnly] client details' Your corrections: only the fields the agent changed
 * @property {Map<string, number>} [fieldRevs] client details: how many times an edit saved a field otherwise than typed
 *   (path -> count), so its box shows the record's value again (record.js agentEdit; a box's `rev` in details-view.jsx, checks-view.jsx)
 * @property {Uint8Array<ArrayBuffer> | null} [pdfBytes]
 * @property {any} [pdfDoc]
 * @property {number} [pdfDraw]
 * @property {any} [pdfTask]
 * @property {any} [pdf]
 * @property {any} [pdfSheet]
 * @property {Map<string, any>} [reports]
 * @property {any} [reportFor]
 * @property {string | null} [pastKey]
 * @property {any} [pastNodes]
 * @property {boolean} [keyOpen]
 * @property {any} [fillingFor]
 * @property {Map<number, string>} [tabSteps]
 * @property {Map<number, { name: string, page: string }>} [stopScreens]  tab id -> the carrier stop screen over its page (coordinator.js)
 * @property {Map<string, any>} [aiDocks]
 * @property {any} [pdfReturn]
 * @property {boolean} [detailsOpen]
 * @property {any} [detailsReturn]
 * @property {{ summary: QuoteSummary, saved: string | null, receipt?: { id: string, file: string } } | null} [summary]  the quote summary open over the panel, and what Save summary said
 * @property {any} [summaryReturn]
 * @property {any} [browserWindow]
 * @property {boolean} [closing]
 * @property {Set<string>} [agentPageEdits]  steps/pages the agent edited directly on the rater page (pageEditScope)
 * @property {string | null} [fillingLock]  the id of what took `filling` (a fill's run, an AI apply's or a row pick's token); null once let go
 * @property {number} [resetDepth]  how many intake changes hold `resetting` (intake.js loadFile, pdf-view.js clearClient and
 *   newQuote): it lifts when the last is done
 * @property {Map<number, Set<string>>} [frameTimeouts]  tab id -> the frame calls that gave up on a frame (noteFrameTimeout)
 * @property {{ tabId: number, carrier: string | null, page: string, step: string | null, path: string, label: string }[]} [staleFills]  answers a fill put in before the agent corrected the intake (noteStaleFills)
 * @property {{ list: UnitList, index: number, page: string } | null} [unitNamed]  the intake unit the form named (pagekit unitNamed) and the page it was on
 * @property {{ id: number, carrier: CarrierConfig | null, windowId: number } | null} [lookingAt]  another rater's tab in front while the panel stays on the quote tab (tab.js showHeldNote)
 * @property {number | null} [quoteMove]  the tab the agent asked to move the quote to, until followed
 * @property {{ session: string | null, seen: Set<string> } | null} [keptLogged]  the kept answers logged in this usage session (coordinator.js)
 * @property {Map<number, { scope: string, given: Map<string, { path: string | null, shown: string | null }> }>} [givenEarlier]  what a tab's fills gave before the panel opened (core.js restoreReports)
 * @property {number | null} [activeTab]  the tab the panel last had its quote on, read from storage (sidepanel.js)
 * @property {ActiveUnits} [savedActive]  `active` as it was when the panel opened (sidepanel.js)
 * @property {ReturnType<typeof setTimeout>} [itemsTimer]  the pending checkItems call (fill.js)
 * @property {Map<number, string>} [quoteOwners]  tab id -> the intake its quote was started with (quote-owner.js)
 * @property {Set<number>} [quoteEntries]  tabs whose next quote starts with the intake loaded when they reach it (quote-owner.js)
 * @property {Map<number, { text: string, at: number, start: boolean, intakeId: string | null }>} [quoteClicks]  tab id -> the agent's last button click there (quote-owner.js)
 * @property {Map<number, number>} [quoteOpeners]  tab id -> the tab that opened it, until its first address (quote-owner.js)
 * @property {Map<number, string>} [quoteStarts]  tab id -> the intake whose start-button click opened the tab (quote-owner.js)
 * @property {Map<number, { intakeId: string, at: number }>} [quoteArrivals]  tab id -> a started tab's first binding on a quote (quote-owner.js)
 * @property {Set<number>} [quoteTabs]  tabs last seen on one of the carrier's quote pages (quote-owner.js)
 * @property {boolean} [newQuoteFailed]  this intake's New quote couldn't remove the records: no fill starts until a New quote
 *   for it finishes (pdf-view.js newQuote; intake.js loadFile and sidepanel.js from core.js fillsHeld)
 * @property {boolean} [defaultsOn] agent defaults: whether this copy of the panel shows the feature
 *   (agent-defaults/store.js `show`): the Settings section, the quote's question, the client pill.
 * @property {boolean} [defaultsDev] whether the developer's switch for it is drawn (every copy but the store build).
 * @property {{ v: 1, active: string | null, activeFor: string | null, profiles: Record<string, DefaultsProfile> } | null} [agentDefaults]
 *   the stored defaults profiles, null until read.
 * @property {string | null} [defaultsInitials] the agent's initials the profiles need.
 * @property {any} [defaultsChip] what the client strip's defaults pill says for this quote (agent-defaults/store.js).
 * @property {number} [rowsDrawn] bumped when a report row's record changes, so report-view.jsx draws it again.
 * @property {number} [rowsAll] bumped when a row no kept report holds changes: every report list draws again (drawList, LIVE-09).
 */

/**
 * What the panel keeps per quote tab while another tab is in front (tab.js refreshTab, coordinator.js tabMaps): the
 * fields of PanelState that belong to one tab.
 * @typedef {Pick<PanelState, 'filled' | 'labels' | 'choices' | 'autoPages' | 'autoPaused' | 'unreadRetried' | 'triedAgain' | 'agentKeys' | 'agentPageEdits' | 'doneActions' | 'unitForms' | 'unitShown' | 'visitedPages' | 'doneSteps' | 'advanceRetried' | 'assistPage' | 'unitNamed' | 'active'>} TabSession
 */

/**
 * Zustand vanilla store for the side panel state.
 * @typedef {import('zustand/vanilla').StoreApi<PanelState>} PanelStore
 */

/**
 * Identifier of the screen currently shown by the side panel (`screenFor` in
 * `sidepanel/panel/screen.js`), derived from `intake`, `view`, `settingsOpen` and `dock`:
 * - `start`: no intake loaded yet (Home; `DOCK.start`)
 * - `norater`: intake loaded, no supported rater tab in front (`DOCK.openRater`)
 * - `unreadable`: active tab's URL cannot be read by the extension (`DOCK.unreadable`)
 * - `preview`: panel opened outside the Chrome extension (`DOCK.preview`)
 * - `portal`: carrier site outside a quote page (`DOCK.portal`)
 * - `stopped`: carrier stop page or referral screen (`DOCK.stopped`)
 * - `yours`: carrier stop step or screen left to the agent (`DOCK.yours`)
 * - `hold`: quote state on the page disagrees with the intake (`DOCK.stateHold`, `alt: 'fill-anyway'`)
 * - `defaults`: waiting on whose defaults this quote takes (`DOCK.defaultsAsk`, `DOCK.defaultsHeld`)
 * - `owner`: rater tab's quote was not started with this intake (`DOCK.otherClient`)
 * - `ready`: quote page ready to fill before a report exists (`DOCK.ready`)
 * - `filling`: fill running on the active tab, including when the page hasn't answered (`FILLING`)
 * - `elsewhere`: fill running on another tab (`FILLING.elsewhere`)
 * - `review`: filled page in review (`continueSaid`: `needs`, `waiting`, `check`, `yours` with `alt: 'fill-again'`, `ready-continue`)
 * - `stopped-fill`: fill halted after the agent clicked Stop (`DOCK.stoppedFill`)
 * - `error`: fill ended with an error (`DOCK.error`)
 * - `ai`: AI picks waiting for approval before Continue (`DOCK.ai`)
 * - `finished`: quote at the step or action where TNI stops, with Quote summary (`DOCK.finished`)
 * - `continued`: transitional state right after Continue was clicked (`CONTINUE.continued`)
 * - `check`: intake checks view (`state.view === 'check'`)
 * - `settings`: Settings open over the panel (`state.settingsOpen`)
 * @typedef {'start' | 'norater' | 'unreadable' | 'preview' | 'portal' | 'stopped' | 'yours' | 'hold' | 'defaults' | 'owner' | 'ready' | 'filling' | 'elsewhere' | 'review' | 'stopped-fill' | 'error' | 'ai' | 'finished' | 'continued' | 'check' | 'settings'} PanelScreen
 */

/**
 * Shape of `state.dock` (`renderDock` in `coordinator.js`, built from `dockFor`, `fillingSaid`
 * and `continueSaid` and read by `steps-view.jsx`, `screen-view.jsx` and `screen.js`).
 * @typedef {object} DockSnapshot
 * @property {string} [phase] dock phase id (`start`, `off`, `ready`, `filling`, `needs`, `done`, …)
 * @property {'bad' | 'warn' | 'good' | 'blue' | 'ai'} [tone] colour tone of the dock and its primary button
 * @property {string} [eyebrow] short status label above the dock title
 * @property {string} [title] main dock heading for the current phase
 * @property {string} [sub] supporting line under the dock title
 * @property {string} [button] id of the primary dock button shown (`fill`, `fill-stop`, `dock-next`, `look-right`, `ai-approve`, `dock-summary`, `dock-defaults`)
 * @property {string} [label] text overridden on the primary dock button
 * @property {boolean} [disabled] whether the primary dock button starts disabled
 * @property {string} [alt] action key for `#dock-alt` (`fill-again` or `fill-anyway`)
 * @property {string} [altLabel] text shown on `#dock-alt`
 * @property {string} [go] `#fill[data-go]` mode (`continue` when `#fill` continues instead of filling)
 * @property {number | boolean} [progress] fill progress fraction (`0..1`) or `true` when indeterminate
 * @property {string} [progressSaid] accessible announcement string for the progress bar
 * @property {boolean} [hidden] whether `#dock` is hidden while Settings is open (`settingsOpen && button !== 'fill-stop'`)
 * @property {string} [report] report status attribute mirrored to `#dock[data-report]`
 * @property {boolean} [busy] while a fill runs: the dock's buttons other than Stop are disabled
 * @property {boolean} [manualFinish] the agent handles declaration and submission on the carrier page
 * @property {string} [paused] footer note when automatic filling is paused on the active tab
 */

/**
 * A fill's waits for the page, by what each was for (its `why`: answer, round, load, continue, …;
 * `other` for one without): how many (`n`), their total ms (`ms`), how many ran to their limit
 * (`limit`), and their total slack in ms (`slack`: the part of each wait that ended quiet after the
 * last change, busy page, undefined component or request it saw). At most 12 kinds; whole numbers
 * only, nothing of the page. The kit tallies them per frame (adapter.js settle); fill_run sums them
 * (src/usage.js waitSummary), and the server keeps them in that shape (server/index.mjs RUN_FIELDS).
 * @typedef {Record<string, { n: number, ms: number, limit: number, slack: number }>} FillRunWaits
 */

/**
 * A fill the panel says is running, over its 'fill-watch' port to the service worker
 * (sidepanel/panel/fill-watch.js to src/fill-watch.js): the worker stops that run (the kit's
 * stopRun) if the port goes while it runs. The panel says `{ tabId: null }` once the fill ended.
 * @typedef {{ tabId: number, run: string, world: 'MAIN' | 'ISOLATED' }} WatchedRun
 */

/**
 * Another separate button read as the Continue just pressed (pagekit advanceAmbiguity): `n` buttons
 * in all, `dialog` of them in a dialog or modal (`clickedDialog`: the pressed one too), `form` others
 * in a different form (or outside one), `pair` others in the same form, or all outside one, with the
 * same words (a top and bottom bar); across a dialog neither is counted. Counts up to 50 (`n`), never
 * a button's words. fill_run keeps it as is; the server checks its shape (server/index.mjs
 * ambiguousContinue).
 * @typedef {{ n: number, dialog: number, form: number, pair: number, clickedDialog: boolean }} AmbiguousContinue
 */

/**
 * What the page kit (src/kit/pagekit.js) puts on the page as `globalThis.__raterKit`: the methods the
 * panel calls through executeScript (runKit in sidepanel/panel/fill.js types each call by the
 * arguments it passes and the result it returns). A function injected that way can't import, so this
 * is the one place the panel and the kit meet: the kit's assignment is checked against it, and so is
 * every `globalThis.__raterKit?.name(...)` in an injected function. The methods that are the kit's
 * own exports are typed as those, so a renamed or reshaped one shows up here. A frame without the
 * kit answers null, so every call is optional.
 * @typedef {object} RaterKit
 * @property {number} version
 * @property {string} build
 * @property {(plan: PlanStep[], options?: FillOptions) => Promise<FillReport>} fill
 * @property {() => any[]} timeline  the last fill's timeline, for one whose report never came back
 * @property {typeof import('./src/kit/cursor.js').progress} progress
 * @property {typeof import('./src/kit/cursor.js').stop} stop
 * @property {typeof import('./src/kit/cursor.js').stopRun} stopRun
 * @property {(answers: Array<{ key: string, label?: string, value: any, note?: string, expected?: any }>, expectedSnapshots?: string[] | null, guardToken?: string, options?: { stopSteps?: string[], by?: 'ai' | 'agent', trace?: boolean }) => Promise<any[]>} answer
 * @property {typeof import('./src/kit/guard.js').answerEdits} answerEdits
 * @property {typeof import('./src/kit/units.js').listed} listed
 * @property {typeof import('./src/kit/units.js').unitList} unitList
 * @property {typeof import('./src/kit/units.js').unitListsNow} unitListsNow
 * @property {typeof import('./src/kit/units.js').unitFormsNow} unitFormsNow
 * @property {typeof import('./src/kit/marks.js').markKey} markKey
 * @property {typeof import('./src/kit/marks.js').reveal} reveal
 * @property {typeof import('./src/kit/marks.js').aiBanner} aiBanner
 * @property {typeof import('./src/kit/marks.js').clear} clear
 * @property {typeof import('./src/kit/capture.js').readBack} readBack
 * @property {typeof import('./src/kit/capture.js').present} present
 * @property {typeof import('./src/kit/capture.js').capture} capture
 * @property {typeof import('./src/kit/capture.js').decisionSnapshot} decisionSnapshot
 * @property {typeof import('./src/kit/dom.js').receipt} receipt
 * @property {typeof import('./src/kit/dom.js').signature} signature
 * @property {typeof import('./src/kit/dom.js').stepKey} step
 * @property {typeof import('./src/kit/adapter.js').pageBusy} busy
 */

/**
 * `globalThis.__raterFieldKey` (src/content/field-key.js): the function that names a field, with its
 * helpers on it.
 * @typedef {((el: any, options?: { q?: string | number | null, radio?: boolean }) => string) & {
 *   version: number, build: string,
 *   rowKeyBase: (key: string) => string | null,
 *   legacyKey: (el: any, options?: { q?: string | number | null }) => string | null,
 *   dataName: (el: any) => string | null,
 *   ref: (el: any) => string | null,
 * }} FieldKeyReader
 */


/**
 * One frame's answer to a call of the kit (runKit): what the injected function returned there, or
 * null where the frame had no kit (a new document) or the function returned nothing.
 * @template R
 * @typedef {{ frameId: number, documentId?: string, result: Awaited<R> | null }} KitFrameResult
 */

/**
 * One question's change as the recorder (src/content/recorder.js) reports it, in a `field_changes`
 * message. `agent`: made by the agent's own hand, not the page or a fill.
 * @typedef {object} RecorderChange
 * @property {string} key
 * @property {string | null} q
 * @property {string} label
 * @property {string} kind
 * @property {any} combo
 * @property {true} [date]
 * @property {string} before
 * @property {string} after
 * @property {boolean} agent
 */

/**
 * What the usage recorder says to the panel about the page it runs in, one shape per `event`
 * (recorder.js `send`; the panel's onRecorderMessage, noteStep and noteLiveItems read them). `step` is
 * the step on screen as the recorder reads it; `forms` the unit forms on screen (the kit's
 * unitFormsNow), which only GEICO's page draws. A `recorder_error` names no page, and the events with
 * no step say `step?: undefined`, so a listener may read it from any of them.
 * @typedef {{ event: 'page_view', page: string, from: string | null, step?: string | null, fields: number, title?: string }
 *   | { event: 'field_changes', page: string, step?: string | null, forms: ReturnType<typeof import('./src/kit/units.js').unitFormsNow> | null, changes: RecorderChange[] }
 *   | { event: 'new_fields', page: string, step?: string | null, keys: string[] }
 *   | { event: 'removed_fields', page: string, step?: undefined, keys: string[] }
 *   | { event: 'new_messages', page: string, step?: undefined }
 *   | { event: 'list_shown', page: string, step?: string | null }
 *   | { event: 'step_shown', page: string, step: string }
 *   | { event: 'agent_click', page: string, step?: string | null, text: string, forms?: ReturnType<typeof import('./src/kit/units.js').unitFormsNow> | null }
 *   | { event: 'recorder_error', page?: undefined, step?: undefined, message: string, stack: string }} RecorderEvent
 */

/**
 * A message of the extension's own that reaches the side panel through chrome.runtime.sendMessage,
 * told apart by `ra` (and then `event`): the recorder's events (`usage`), a developer recording's
 * batches of trace events (`trace`) and the panel copies' word to each other (`panel`: Pop out and
 * Dock). Each listener (sidepanel.js) answers the `ra` it knows and leaves the rest.
 * @typedef {({ ra: 'usage' } & RecorderEvent)
 *   | { ra: 'trace', events: any[], dropped: number, v: number, recorder: number | null }
 *   | { ra: 'panel', event: 'opened', id: string, at: number, popped: boolean }
 *   | { ra: 'panel', event: 'handoff', id: string, to: string, intakeId: string | null, tabSteps: any[], stopScreens: any[], quoteStates: any[], layoutReadyTabs: number[] }} PanelMessage
 */

/**
 * The part of chrome.runtime.MessageSender the panel's listeners read: the tab and frame a message came from.
 * @typedef {{ tab?: Partial<chrome.tabs.Tab>, frameId?: number }} MessageSource
 */

/**
 * A command the panel sends to a tab's page scripts (chrome.tabs.sendMessage): the recorder's pause
 * and resume around a fill, and the stop of a developer recording's trace.
 * @typedef {{ ra: 'recorder', cmd: 'pause' | 'resume' } | { ra: 'trace', cmd: 'stop' }} PageMessage
 */

/**
 * What the extension keeps under a fixed key of chrome.storage.local, by key. Each key has one reader
 * and writer module (the comments there say why and for how long), and a key that isn't here (the
 * per-tab `doneActions:`, `unitForms:` and `keptWork:` records, whose key is built) is read where it
 * is made. A stored shape changes only through a migration (src/storage-version.js). A get
 * or set casts what it reads or writes to `Partial<StoredLocal>`, so a value under one of these keys
 * is checked against it; nothing here runs.
 * @typedef {object} StoredLocal
 * @property {any[]} usageLog  the events not yet uploaded, as logged (sidepanel/usage-log.js; also its `usage_lost` marker, which UsageEvent leaves out)
 * @property {any[]} usageRejected  the events the server refused, each with its `rejectedBecause`
 * @property {number} usageSeq  the last event number of this computer
 * @property {string} usageInstall  this copy's random id
 * @property {Record<string, any>} settings  the panel's switches and the agent's initials
 * @property {number} storageVersion  the stored data's version (src/storage-version.js)
 * @property {string} whatsNewSeen  the newest version whose notes were said
 * @property {string} updateReady  a downloaded version waiting for the extension to reload
 * @property {{ left?: number, top?: number, width?: number, height?: number }} panelWindow  the popped-out window's last bounds
 * @property {Record<string, number>} captureCounts  a developer capture's next number, per scenario
 * @property {any[]} aiPendingDecisions  AI decisions awaiting the agent's approval, as fingerprints
 * @property {string[]} testIntakes  intakes marked as a test run, newest last
 * @property {any[]} agentEditedKeys  the keys the agent edited, scoped to an intake and tab
 * @property {Record<string, number>} intakesSeen  when each intake (by fingerprint) was last loaded
 * @property {number} keptWorkClear  a Clear of kept work that failed, and the time it covers
 * @property {unknown} agentDefaults  the agent's defaults profiles, read whole (a shape it doesn't know is none)
 * @property {boolean} agentDefaultsHidden  the developer hid the agent-defaults feature in this copy
 */
