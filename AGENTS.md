# Project guidance

TNI Rater Autofill: a Chrome MV3 extension (JavaScript with JSDoc types) that fills commercial-auto carrier quote pages from an intake PDF.
Checks: `npm test`, `npm run typecheck`, `npm run lint`.

- TNI's own rules and exceptions beat what is usual elsewhere: a TNI standard (a `kind: 'standard'` entry in `src/ai/rulebook/`), and a comment naming TNI or the maintainer with a date, record a decision. Don't "fix" one to match common practice; say what you found and ask the maintainer. Otherwise don't invent client facts or insurance answers: keep missing information, an explicit No and not applicable apart, and an existing default is not proof that it fits every client.
