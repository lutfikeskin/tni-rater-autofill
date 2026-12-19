import { createServer } from 'node:http';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { build } from 'vite';
import { compare, validSelection, questions, carriers } from './compare.mjs';
import { randomUUID } from 'node:crypto';
import { runLab, reviewAction, preview, version, validSettings } from './lab/run.mjs';
import { layoutSurvey } from './lab/layouts.mjs';
import { extensionOrigin, classifyApproved } from './extension/luna.mjs';
import { validateBatch } from './extension/policy.mjs';
import { createPilot } from './pilot/store.mjs';
import { liveStore } from './live-store.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const runId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const mime = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  png: 'image/png',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

export async function assets() {
  const bundle = await build({
    root: join(root, 'web'),
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: 'error',
    build: { write: false, modulePreload: false },
  });
  if (!('output' in bundle)) throw new Error('Expected one local app bundle');
  return new Map(
    bundle.output.map((file) => [
      file.fileName === 'index.html' ? '/' : '/' + file.fileName,
      {
        type: mime[file.fileName.split('.').at(-1)],
        data: file.type === 'chunk' ? file.code : file.source,
      },
    ]),
  );
}

async function key(name) {
  if (process.env[name]) return process.env[name].trim();
  try {
    return parseEnv(await readFile(join(root, '../../.env'), 'utf8'))[name]?.trim();
  } catch {
    return null;
  }
}

export function createApp({
  apiKey,
  googleKey = null,
  files = new Map(),
  directory = join(root, '.runs'),
  run = compare,
  fetchImpl = globalThis.fetch,
}) {
  let running = null;
  const labDir = join(directory, 'matching');
  const libraryPath = join(labDir, 'library-' + version + '.json');
  const readRun = async (id, folder = directory) =>
    JSON.parse(await readFile(join(folder, id + '.json'), 'utf8'));
  async function library() {
    try {
      return JSON.parse(await readFile(libraryPath, 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return {};
      throw e;
    }
  }
  async function save(path, value) {
    const temp = path + '.' + randomUUID() + '.tmp';
    await writeFile(temp, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  }
  async function history(folder = directory) {
    const entries = [];
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const file of await readdir(folder, { withFileTypes: true })) {
      const id = file.name.slice(0, -5);
      if (!file.isFile() || !file.name.endsWith('.json') || !runId.test(id)) continue;
      const old = await readRun(id, folder);
      entries.push({
        id,
        startedAt: old.startedAt,
        mode: old.mode,
        carriers: old.carriers,
        questions: old.rows.length,
        ...(folder === labDir && {
          retried: !!old.retry,
          readerErrors: old.extractionErrors,
          engineErrors: old.engines.some((e) => e.summary.error > 0),
        }),
        hasErrors:
          old.extractionErrors > 0 || old.engines.some((e) => e.summary.errors || e.summary.error),
      });
    }
    return entries.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  const live = liveStore(directory, save);
  const pilot = createPilot(directory, save, { openai: apiKey, google: googleKey }, fetchImpl);
  return createServer(async (req, res) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    );
    const extensionRequest =
      ['/api/preview/pilot', '/api/preview/luna', '/api/preview/test', '/api/preview/library'].includes(
        req.url,
      ) && req.headers.origin === extensionOrigin;
    if (
      req.headers.host !== host ||
      (!extensionRequest && req.headers.origin && req.headers.origin !== 'http://' + host)
    )
      return json(403, { error: 'Local access only.' });
    try {
      if (req.url === '/api/live' && req.method === 'GET') return json(200, await live.dashboard());
      if (req.url === '/api/pilot' && req.method === 'GET') return json(200, await pilot.dashboard());
      const pilotVote = req.url === '/api/pilot/vote';
      const decision = pilotVote || req.url === '/api/live/decision';
      if (extensionRequest || decision) {
        if (decision && req.headers.origin !== 'http://' + host)
          return json(403, { error: 'Use Live Testing.' });
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json')
          return json(403, { error: 'Expected a preview request.' });
        const limit =
          req.url === '/api/preview/test' || req.url === '/api/preview/pilot' ? 4_000_000 : 24000;
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body += chunk;
          if (body.length > limit) return json(413, { error: 'Too many options.' });
        }
        let batch;
        try {
          batch = JSON.parse(body);
        } catch {
          return json(400, { error: 'Invalid request.' });
        }
        if (pilotVote || req.url === '/api/preview/pilot') {
          const result = await (pilotVote ? pilot.vote(batch) : pilot.handle(batch));
          return json(result.status, result.body);
        }
        if (req.url === '/api/preview/library') {
          if (body !== '{}') return json(400, { error: 'Unexpected request body.' });
          return json(200, await live.library());
        }
        if (decision || req.url === '/api/preview/test') {
          const result = await (decision ? live.decide(batch) : live.record(batch));
          return json(result.status, result.body);
        }
        if (!apiKey) return json(503, { error: 'Local key unavailable.' });
        if (!validateBatch(batch)) return json(400, { error: 'Invalid question list.' });
        if (running) return json(409, { error: 'Local comparison in progress.' });
        running = { done: 0, total: 1 };
        try {
          return json(200, await classifyApproved(batch, apiKey, fetchImpl));
        } catch {
          return json(502, { error: 'No validated suggestions returned.' });
        } finally {
          running = null;
        }
      }
      if (req.method === 'GET') {
        const file = files.get(req.url);
        if (file) {
          res.writeHead(200, { 'Content-Type': file.type });
          return res.end(file.data);
        }
        if (req.url === '/api/status') return json(200, { running });
        if (req.url === '/api/matching')
          return json(200, {
            ...preview(),
            ready: !!apiKey,
            running,
            history: await history(labDir),
            library: await library(),
          });
        if (req.url === '/api/layouts') return json(200, layoutSurvey());
        if (req.url === '/api/state')
          return json(200, {
            ready: !!apiKey,
            running,
            history: await history(),
            preview: questions(carriers),
          });
        const id = req.url.split('/')[3];
        if (runId.test(id) && req.url === '/api/history/' + id) return json(200, await readRun(id));
        if (runId.test(id) && req.url === '/api/matching/' + id)
          return json(200, await readRun(id, labDir));
      }
      const lab = req.url === '/api/matching/run';
      const review = req.url === '/api/matching/review';
      if (req.method !== 'POST' || !(lab || review || req.url === '/api/run'))
        return json(404, { error: 'Not found.' });
      if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json')
        return json(403, { error: 'Start the comparison in the local app.' });
      let body = '';
      for await (const part of req) {
        body += part;
        if (body.length > 512) return json(413, { error: 'Select carriers and a mode only.' });
      }
      let selection;
      try {
        selection = JSON.parse(body);
      } catch {
        selection = null;
      }
      if (review) {
        if (
          !runId.test(selection?.id) ||
          typeof selection.id !== 'string' ||
          Object.keys(selection).some((k) => !['id', 'rowId', 'engine', 'action'].includes(k))
        )
          return json(400, { error: 'Invalid review.' });
      } else {
        if (!(lab ? validSettings(selection) : validSelection(selection)))
          return json(400, { error: 'Choose carriers and a valid mode.' });
        if ((!lab || selection.mode === 'live') && !apiKey)
          return json(503, { error: 'No OpenAI key configured on this Mac.' });
      }
      if (running) return json(409, { error: 'A comparison is already running.' });
      running = { done: 0, total: 0 };
      try {
        const folder = lab || review ? labDir : directory;
        await mkdir(folder, { recursive: true, mode: 0o700 });
        if (review) {
          const updated = reviewAction(await readRun(selection.id, labDir), selection, await library());
          if (!updated)
            return json(400, { error: 'Choose a valid mapping from the current test suite.' });
          await save(libraryPath, updated);
          return json(200, { library: updated });
        }
        const progress = (state) => {
          running = state;
        };
        const result = lab
          ? await runLab(selection, { apiKey, progress, library: await library() })
          : await run(selection, { apiKey, progress });
        await save(join(folder, result.id + '.json'), result);
        json(200, result);
      } finally {
        running = null;
      }
    } catch {
      json(500, {
        error: 'Could not complete the request. Check local history before starting another run.',
      });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createApp({
    apiKey: await key('OPENAI_API_KEY'),
    googleKey: await key('GEMINI_API_KEY'),
    files: await assets(),
  });
  app.listen(8796, '127.0.0.1', () => console.log('AI Fill · http://127.0.0.1:8796/'));
}
