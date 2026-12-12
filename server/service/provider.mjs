// Proxy validated requests and account for per-service daily usage.
import fs from 'node:fs';
import path from 'node:path';
import { lunaRequestError, decisionsRequestError } from './requests.mjs';

// The tokens a request's framing may add beyond its own bytes (roles, message separators), for an
// answer counted at its most.
const LUNA_FRAME_TOKENS = 64;

// Count only non-negative whole tokens reported by the provider.
const tokenCount = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

// When usage is unavailable, the upper bound includes a token per byte of the
// request (four characters per token undercounted other scripts and punctuation,
// CodeRabbit on #375) plus framing. Luna also charges the full output bound.
const estimatedInput = (body) => Buffer.byteLength(JSON.stringify(body)) + LUNA_FRAME_TOKENS;

function lunaCost(usage, body) {
  const input = tokenCount(usage?.input_tokens);
  const output = tokenCount(usage?.output_tokens);
  if (input === null || output === null) {
    return { input: estimatedInput(body), output: body.max_output_tokens, estimated: true };
  }
  return { input, output, estimated: false };
}

function decisionsCost(usage, body) {
  const input = tokenCount(usage?.input_tokens) ?? tokenCount(usage?.total_tokens);
  return { input: input ?? estimatedInput(body), estimated: input === null };
}

// Each server instance keeps its own counters and provider settings.
export function createProviders({
  dataDir,
  openaiKey,
  fetchImpl,
  logLine,
  openaiUrl,
  lunaTimeoutMs,
  lunaDailyLimit,
  lunaDailyTokens,
  decisionsUrl,
  decisionsTimeoutMs,
  decisionsDailyLimit,
  decisionsDailyTokens,
}) {
  // One UTC day per service. Only counts go to disk, never requests or responses.
  // Retain each service's existing JSON keys and order across restarts (audit
  // 2026-11-07, SRV-12). A failed write leaves the count in memory.
  function dailyUsage(key, label, fields) {
    const dir = path.join(dataDir, key);
    const file = (day) => path.join(dir, `${day}.json`);
    let current;

    function today() {
      const day = new Date().toISOString().slice(0, 10);
      if (day === current?.day) return current;
      let saved;
      try {
        saved = JSON.parse(fs.readFileSync(file(day), 'utf8'));
      } catch (error) {
        if (error?.code !== 'ENOENT') {
          logLine(
            {
              msg: `${label} usage for ${day} unreadable (${error?.name ?? 'error'}): counting from 0`,
              [key]: 'usage unreadable',
              day,
              error: error?.name ?? 'error',
            },
            'error',
          );
        }
      }
      current = { day };
      for (const field of fields) current[field] = tokenCount(saved?.[field]) ?? 0;
      return current;
    }

    function save() {
      try {
        fs.mkdirSync(dir, { recursive: true });
        const target = file(current.day);
        const tmp = `${target}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(current));
        fs.renameSync(tmp, target);
      } catch (error) {
        logLine(
          {
            msg: `${label} usage not saved: the count goes on in memory`,
            [key]: 'usage not saved',
            error: error?.name ?? 'error',
          },
          'error',
        );
      }
    }

    return { today, save };
  }

  const lunaProxy = {
    key: 'luna',
    label: 'Luna',
    provider: 'OpenAI',
    url: openaiUrl,
    timeoutMs: lunaTimeoutMs,
    limit: lunaDailyLimit,
    budget: lunaDailyTokens,
    validate: lunaRequestError,
    errorCode: /^[a-z0-9_]{1,40}$/,
    cost: lunaCost,
    usage: dailyUsage('luna', 'Luna', ['requests', 'inputTokens', 'outputTokens', 'estimated']),
  };
  const decisionsProxy = {
    key: 'decisions',
    label: 'Decisions',
    provider: 'OpenAI Decisions',
    url: decisionsUrl,
    timeoutMs: decisionsTimeoutMs,
    limit: decisionsDailyLimit,
    budget: decisionsDailyTokens,
    validate: decisionsRequestError,
    errorCode: /^[a-z0-9_]{1,40}$/i,
    cost: decisionsCost,
    usage: dailyUsage('decisions', 'Decisions', ['requests', 'inputTokens', 'estimated']),
  };

  async function askModel(service, body, done, res) {
    const problem = service.validate(body);
    if (problem) return done(400, { error: problem });
    const { key, label, provider, usage, limit, budget } = service;
    const totals = (day) => ({
      requests: day.requests,
      limit,
      tokens: day.inputTokens + (day.outputTokens ?? 0),
      budget,
    });
    const day = usage.today();
    const counts = totals(day);
    if (counts.requests >= limit || counts.tokens >= budget) {
      res.setHeader('retry-after', '3600');
      if (counts.requests >= limit) {
        return done(429, { error: `daily ${label} limit reached` }, { [key]: 'limit', ...counts });
      }
      return done(
        429,
        { error: `daily ${label} token budget reached` },
        { [key]: 'budget', ...counts },
      );
    }
    // Counted before the call: a request OpenAI refuses or doesn't answer still counts.
    day.requests++;
    usage.save();

    // The timeout includes reading the entire body, even after headers arrive (#416).
    const signal = AbortSignal.timeout(service.timeoutMs);
    const gaveUp = (error) =>
      done(
        504,
        { error: `${provider} did not answer` },
        {
          [key]: 'no answer',
          error: error?.name ?? 'error',
        },
      );
    let upstream;
    try {
      upstream = await fetchImpl(service.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${openaiKey}` },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      return gaveUp(error);
    }

    // An error body may echo private request data. Keep only a checked code
    // and status. A refused server key or exhausted credit is TNI's to fix.
    if (!upstream.ok) {
      let code = '';
      try {
        const candidate = (await upstream.json())?.error?.code;
        if (typeof candidate === 'string' && service.errorCode.test(candidate)) code = candidate;
      } catch {
        if (signal.aborted) return gaveUp(signal.reason);
      }
      const refused = [401, 403, 404].includes(upstream.status) || code === 'insufficient_quota';
      const status = refused ? 424 : upstream.status;
      const retry = upstream.headers.get('retry-after');
      if (retry && status !== 424) res.setHeader('retry-after', retry);
      return done(
        status,
        { error: `${provider} returned HTTP ${upstream.status}` },
        {
          [key]: 'upstream',
          upstream: upstream.status,
          ...(code ? { code } : {}),
        },
      );
    }

    let json;
    try {
      json = await upstream.json();
    } catch {
      if (signal.aborted) return gaveUp(signal.reason);
      return done(502, { error: `${provider} sent an unreadable answer` }, { [key]: 'unreadable' });
    }

    // A request crossing midnight charges its tokens to the new UTC day.
    const cost = service.cost(json?.usage, body);
    const now = usage.today();
    now.inputTokens += cost.input;
    if (cost.output !== undefined) now.outputTokens += cost.output;
    if (cost.estimated) now.estimated++;
    usage.save();
    done(200, json, {
      [key]: 'answered',
      ...totals(now),
      in: cost.input,
      ...(cost.output !== undefined ? { out: cost.output } : {}),
      ...(cost.estimated ? { estimated: true } : {}),
    });
  }

  function endpoint(service) {
    return {
      ask: (body, done, res) => askModel(service, body, done, res),
      health: () => ({
        ...service.usage.today(),
        limit: service.limit,
        budget: service.budget,
      }),
    };
  }

  return { luna: endpoint(lunaProxy), decisions: endpoint(decisionsProxy) };
}
