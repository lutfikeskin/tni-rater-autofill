# Luna assistance

Unresolved choice questions shown in the panel for the agent to accept or dismiss, with automatic picks held until approved. The packaged mock intercepts OpenAI and never sends a live provider request.

## Prove it

- Run `npm run mock:luna` after `npm run package` (Playwright installed).
- Proof: exit 0, with stdout kept in `reviews/verify-tni-rater/luna-assistance/stdout.txt`. Label it `Luna mock`: it does not measure live accuracy, latency or billed tokens.

## Gotchas

- Do not run `npm run ai:eval -- --live` as this feature. A live eval needs `OPENAI_API_KEY` and is a separate, explicit ask.
- The Luna mock turns uploads off; `e2e:extension` uses a throwaway local server instead. Don't mix the two setups in one Chrome profile.
- Committed eval cases are synthetic, not expert-reviewed accuracy.
