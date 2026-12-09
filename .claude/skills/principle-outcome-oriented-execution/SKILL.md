---
name: principle-outcome-oriented-execution
description: "Apply during planned rewrites and migrations with explicit phase boundaries. Converge on the target architecture; don't preserve smooth intermediate states with throwaway compatibility code."
---

# Outcome-Oriented Execution

Optimize for the intended, verifiable end state rather than preserving smooth intermediate states.

**Why:** Keeping every intermediate step fully stable often creates temporary compatibility code that becomes long-lived debt. Converge on the target architecture and prove correctness at explicit verification boundaries.

**Core rule:**
- Prioritize end-state integrity over transitional stability
- Intermediate breakage is acceptable when it is planned, scoped, and reversible

**Guardrails:**
- Use this for planned rewrites and migrations with explicit phase boundaries, and only for a migration the maintainer asked for
- Declare where temporary breakage is acceptable
- Keep high-signal checks for actively touched areas while migrating
- Require full static and runtime verification at plan completion (`npm test`, `npm run typecheck`, `npm run lint`, and the mocks [Testing](../../../docs/testing.md) names for what changed)
- Never in what an agent's quote depends on: no intermediate state may weaken the restrictions on binding, buying, submitting, ordering reports or signing, lose an agent's correction, or ship to agents. A released extension is never an intermediate state

---
Adapted from [poteto-claude](https://github.com/foultre/poteto-claude) (MIT, see [the license](../../licenses/poteto-claude-MIT.txt)).
