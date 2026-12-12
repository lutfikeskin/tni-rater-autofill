// Per-address upload limits and the disk space guard.
import fs from 'node:fs';

// Uploads from one address (audit 2026-11-07, SRV-13: the upload token ships in the extension, so
// anyone could fill the volume). Two token buckets per address, in memory: requests and bytes. An
// agent's panel posts at most once a minute plus a few prompt uploads (an intake loaded, a problem
// report), each of at most 500 events and a million characters (sidepanel/usage-log.js), and a
// backlog drains in back-to-back requests. The pilot's log (2026-10 to 11-06) peaked at 9 requests
// and 4.8 MB in a minute, 111 requests in an hour and 8.3 MB in a day, all agents together; an
// office's agents may share one address. Refused with 429 and retry-after; the extension keeps
// the events queued and tries again the next minute.
export const MB = 1024 * 1024;
export const UPLOAD_LIMITS = {
  requests: { size: 120, perMinute: 60 },
  bytes: { size: 100 * MB, perMinute: (25 * MB) / 60 },
};
// At most this many addresses remembered; the longest idle is forgotten first (a full bucket again).
const LIMIT_ADDRESSES = 10_000;
// Uploads stop (507) while DATA_DIR has less free space than this, so the server, the stored log and
// the volume's other files survive a flood; RATER_MIN_FREE_MB sets it, 0 switches the guard off.
export const MIN_FREE_MB = 500;
// RATER_MIN_FREE_MB: unset or blank is MIN_FREE_MB; a number of megabytes from 0 is the threshold.
// Anything else keeps the default, so a mistyped value never switches the guard off.
export function minFreeBytesFrom(raw) {
  if (raw == null || String(raw).trim() === '') return MIN_FREE_MB * MB;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n * MB : MIN_FREE_MB * MB;
}

// One token bucket per key: `size` at most, refilled at `perMinute`. take(key, n) spends n and
// answers 0, or, when the bucket holds less than n, spends nothing and answers the seconds to wait.
function rateLimiter({ size, perMinute }, clock) {
  const perMs = perMinute / 60_000;
  const buckets = new Map();
  return (key, n) => {
    const now = clock();
    const b = buckets.get(key) ?? { tokens: size, at: now };
    b.tokens = Math.min(size, b.tokens + Math.max(0, now - b.at) * perMs);
    b.at = now;
    // Most recently used last, so the first is the longest idle.
    buckets.delete(key);
    buckets.set(key, b);
    if (buckets.size > LIMIT_ADDRESSES) buckets.delete(buckets.keys().next().value);
    if (b.tokens >= n) {
      b.tokens -= n;
      return 0;
    }
    return Math.max(1, Math.ceil((n - b.tokens) / perMs / 1000));
  };
}

// Free bytes on the file system holding `dir`.
export const freeSpaceOf = (dir) => () => {
  const s = fs.statfsSync(dir);
  return s.bavail * s.bsize;
};

export function createCapacity({
  uploadLimits,
  clock,
  clientIpHeader,
  minFreeBytes,
  freeSpace,
  dataDir,
  logLine,
}) {
  const requestLimit = rateLimiter(uploadLimits.requests, clock);
  const byteLimit = rateLimiter(uploadLimits.bytes, clock);
  // Who is uploading: behind a proxy that names the client (Railway's edge sets X-Real-IP, so the
  // image sets RATER_CLIENT_IP_HEADER=x-real-ip), that header's last value; otherwise the socket's.
  const ipHeader = clientIpHeader.toLowerCase();
  const clientIp = (req) =>
    (ipHeader &&
      String(req.headers[ipHeader] ?? '')
        .split(',')
        .at(-1)
        ?.trim()) ||
    req.socket.remoteAddress ||
    '-';
  // Whether DATA_DIR is too full to take uploads: logged when it starts and when it ends. A free-space
  // reading that fails never stops uploads (the guard is a safeguard, the append still reports).
  let diskLow = false;
  let unreadableSaid = false;
  const tooFull = () => {
    if (!minFreeBytes) return false;
    let free;
    try {
      free = freeSpace();
    } catch (e) {
      if (!unreadableSaid)
        logLine(
          {
            msg: `free space on ${dataDir} unreadable: uploads go on without the disk guard`,
            disk: 'unreadable',
            error: e?.name ?? 'error',
          },
          'error',
        );
      unreadableSaid = true;
      return false;
    }
    const low = free < minFreeBytes;
    if (low !== diskLow) {
      const said = `free space on ${dataDir} is ${Math.round(free / MB)} MB, the guard ${Math.round(minFreeBytes / MB)} MB (RATER_MIN_FREE_MB)`;
      const sizes = { freeMB: Math.round(free / MB), guardMB: Math.round(minFreeBytes / MB) };
      if (low)
        logLine(
          {
            msg: `DISK LOW: ${said}: refusing uploads (507) until space is freed`,
            disk: 'low',
            ...sizes,
          },
          'error',
        );
      else logLine({ msg: `disk ok again: ${said}: taking uploads`, disk: 'ok', ...sizes });
      diskLow = low;
    }
    return low;
  };

  return { requestLimit, byteLimit, clientIp, tooFull };
}
