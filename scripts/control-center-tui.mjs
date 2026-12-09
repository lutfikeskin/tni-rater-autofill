#!/usr/bin/env node
// The control center in the terminal (docs/control-center.md): the same numbers and commands as
// npm run cc, drawn with vercel-labs/tui (scripts/lib/control-center/tui-view.mjs). Needs Node 24
// or later (tui's own requirement) and a terminal of at least 100×30.
//
//   npm run cc:tui                              # server-data, reviews/test-intakes.txt
//   node scripts/control-center-tui.mjs [--data server-data] [--tests reviews/test-intakes.txt]
//       [--tz America/New_York] [--offline]
//   node scripts/control-center-tui.mjs mcp     # while one runs: an MCP server for an AI agent
//
// `mcp` lets an agent read the running screen (tui/agent's snapshot) and switch views; it can't
// run a command: every other step it asks for is refused.

const [major] = process.versions.node.split('.').map(Number);
if (major < 24) {
  console.error(`The terminal control center needs Node 24 or later (tui's requirement); this is ${process.versions.node}. The web one runs on Node 22: npm run cc.`);
  process.exit(1);
}

const { runApp } = await import('tui');
const { agentServer } = await import('tui/agent');
const { centerOptions, createCenter } = await import('./lib/control-center/center.mjs');
const { createScreen } = await import('./lib/control-center/tui-view.mjs');

const agent = agentServer({ name: 'tni-control-center', allow: (action) => /tab/i.test(action.component) });
const args = process.argv.slice(2).filter((a) => a !== 'mcp');
let opts;
try { opts = centerOptions(args); } catch (e) { console.error(/** @type {Error} */ (e).message); process.exit(1); }

/** @type {any} */
let snapshot = null;
const center = process.argv.includes('mcp') ? null : createCenter(opts);
/** @type {ReturnType<typeof runApp>|null} */
let app = null;
const screen = createScreen({
  get: () => snapshot,
  run: (id, confirm) => { try { center?.runner.start(id, { confirm }); } catch (e) { screen.state.message = /** @type {Error} */ (e).message; } app?.redraw(); },
  stop: () => center?.runner.stop(),
  refresh: () => { center?.refresh().then(() => { snapshot = center.snapshot(); app?.redraw(); }); },
  quit: () => { center?.stop(); app?.exit(0); },
});

app = runApp({ view: screen.view, keys: (key) => { const took = screen.keys(key); if (took) app?.redraw(); return took; }, mouse: false, agent });
if (center) {
  // The center's parts refresh on their own clocks; a burst of changes draws once.
  let pending = /** @type {NodeJS.Timeout|null} */ (null);
  const redraw = () => { if (pending) return; pending = setTimeout(() => { pending = null; snapshot = center.snapshot(); app?.redraw(); }, 150); };
  center.on(redraw);
  center.start().then(redraw);
  // The clock and the live dot: once a second.
  setInterval(() => app?.redraw(), 1000).unref();
  // While a command runs, its bar's sliding block: about eight frames a second.
  setInterval(() => { if (snapshot?.runs?.some((/** @type {any} */ r) => r.status === 'running')) app?.redraw(); }, 125).unref();
  const code = await app.done();
  center.stop();
  process.exit(code);
}
