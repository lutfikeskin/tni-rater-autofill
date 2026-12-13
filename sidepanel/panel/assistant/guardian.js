// Run the read-only post-fill review and own the lifetime of its React root.
import * as usage from '../../usage-log.js';
import { assistContextKey } from '../../../src/ai/common.js';
import { auditQuote } from '../../../src/ai/providers.js';
import { $ } from '../core/controls.js';
import { aiActionCurrent } from '../core/origins.js';
import { state } from '../core/state.js';
import { panelStore } from '../state-store.js';
import { runKit } from '../fill/kit.js';
import { guardianHolder } from '../ai-view.jsx';
import { runQuoteAudit } from '../guardian.js';
import { agentEdited } from '../scope.js';

// Active imperative React holder for the post-fill Semantic Guardian.
// Tracked so each holder's React root is cleanly unmounted before replacement, when the intake
// changes or is cleared (preventing cross-client persistence), or when a report is replaced.
/** @type {ReturnType<typeof guardianHolder> | null} */
let activeGuardianHolder = null;
let latestAudit = 0;
/** @type {Set<string>} */
let guardianDismissed = new Set();

function clearGuardianHolder() {
  if (activeGuardianHolder) {
    try { activeGuardianHolder.remove(); } catch { /* already unmounted */ }
    activeGuardianHolder = null;
  }
}

panelStore.subscribe((next, prev) => {
  if (next.intake !== prev.intake) {
    clearGuardianHolder();
    guardianDismissed = new Set();
  } else if (next.reportFor !== prev.reportFor && activeGuardianHolder && !activeGuardianHolder.isConnected) {
    clearGuardianHolder();
  }
});

// Quiet, read-only Semantic Guardian audit after a page fill (only when Decisions is ready).
// Never blocks Continue, never mutates carrier controls, stays silent when clean or on 501.
async function runGuardian(frames, ctx, cfg, origin) {
  if (!cfg?.on || !cfg?.decisionsReady || !ctx?.intake?.record) return;
  const audit = ++latestAudit;
  const report = state.reportFor;
  const revision = state.intakeRevision;
  const settings = state.aiSettingsRun;
  const record = ctx.intake.record;
  const active = { ...state.active };
  const isStale = () => audit !== latestAudit || report !== state.reportFor
    || revision !== state.intakeRevision || settings !== state.aiSettingsRun || !aiActionCurrent(ctx, [])
    || ctx.contextKey !== assistContextKey(state.intake?.record, state.active, ctx.carrier?.id);
  if (isStale()) return;
  // A new clean review will have no card callback to retire an older warning.
  clearGuardianHolder();
  let snapshots = [];
  try {
    const snap = await runKit(ctx.tabId, ctx.carrier, () => (globalThis.__raterKit?.decisionSnapshot() ?? null));
    if (Array.isArray(snap)) snapshots = snap;
  } catch { /* fall back to fill frames alone */ }
  if (isStale()) return;

  let holder = null;
  const onDismiss = () => {
    if (activeGuardianHolder === holder) clearGuardianHolder();
    else if (holder) holder.remove();
    holder = null;
  };
  await runQuoteAudit({
    record,
    frames,
    snapshots,
    context: { carrier: ctx.carrier?.id ?? null, page: ctx.page ?? null, active },
    cfg,
    auditQuote,
    isStale,
    dismissedCodes: guardianDismissed,
    origin,
    practice: !!ctx.carrier?.practice,
    agentChanged: (key) => key != null && agentEdited(ctx.page, key),
    onDismiss,
    onLog: (event) => usage.log(event),
    onCard: (card) => {
      if (!card || isStale()) return;
      const report = $('report');
      if (!report) return;
      clearGuardianHolder();
      for (const old of report.querySelectorAll('.guardian-holder')) old.remove();
      holder = guardianHolder();
      activeGuardianHolder = holder;
      const head = report.querySelector('.needs-head');
      if (head) head.before(holder.node); else report.prepend(holder.node);
      holder.say(card);
    },
  });
}

export { runGuardian };
