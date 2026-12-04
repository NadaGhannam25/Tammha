'use strict';
/**
 * Tammha AI relay (QA 48).
 *
 * Google answers "User location is not supported" to some server addresses (here: Render
 * Singapore), so the backend sends its Gemini requests here and this small service, hosted
 * in a supported region, forwards them to Google and returns the answer unchanged.
 *
 * - Only POST /v1beta/models/<model>:generateContent is forwarded (nothing else).
 * - Every request must carry the shared secret (x-relay-secret = RELAY_SECRET).
 * - The Gemini key comes from the backend in x-goog-api-key and is only passed on.
 * - Nothing of the request or the answer is logged (status codes only).
 * - GET /health answers {"ok":true} (used to wake the service up).
 * No dependencies: Node 20+ only.
 */
const http = require('node:http');
const crypto = require('node:crypto');

const GOOGLE = 'https://generativelanguage.googleapis.com';
const PATH = /^\/v1beta\/models\/[A-Za-z0-9._-]{1,80}:generateContent$/;
const MAX_BODY = 20 * 1024 * 1024; // 20 MB (handbook excerpts can be long)
const TIMEOUT_MS = 125_000;

function sameSecret(given, expected) {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(expected || ''));
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function createRelay({ secret, fetchFn = globalThis.fetch, log = console } = {}) {
  if (!secret || secret.length < 24) throw new Error('RELAY_SECRET (at least 24 characters) is required');
  return http.createServer(async (req, res) => {
    const url = (req.url || '').split('?')[0];
    if (req.method === 'GET' && (url === '/health' || url === '/')) return send(res, 200, { ok: true });
    if (req.method !== 'POST' || !PATH.test(url)) return send(res, 404, { error: 'not found' });
    if (!sameSecret(req.headers['x-relay-secret'], secret)) return send(res, 401, { error: 'unauthorised' });
    const key = req.headers['x-goog-api-key'];
    if (!key) return send(res, 400, { error: 'missing key' });

    // read the body (with a size limit)
    const chunks = []; let size = 0; let tooBig = false;
    try {
      for await (const c of req) {
        size += c.length;
        if (size > MAX_BODY) { tooBig = true; break; }
        chunks.push(c);
      }
    } catch { return send(res, 400, { error: 'bad request' }); }
    if (tooBig) return send(res, 413, { error: 'request too large' });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const started = Date.now();
    try {
      const r = await fetchFn(GOOGLE + url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': String(key) },
        body: Buffer.concat(chunks),
        signal: controller.signal,
      });
      const text = await r.text();
      log.log(`gemini ${r.status} in ${Date.now() - started} ms`);
      res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' });
      res.end(text);
    } catch (e) {
      const timedOut = e && e.name === 'AbortError';
      log.log(`gemini ${timedOut ? 'timeout' : 'network error'} after ${Date.now() - started} ms`);
      send(res, timedOut ? 504 : 502, { error: timedOut ? 'timeout' : 'upstream unreachable' });
    } finally {
      clearTimeout(timer);
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 10000;
  createRelay({ secret: process.env.RELAY_SECRET }).listen(port, () => console.log(`Tammha AI relay listening on ${port}`));
}

module.exports = { createRelay };
