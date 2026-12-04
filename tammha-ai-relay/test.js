'use strict';
// node test.js : checks the relay without calling Google (a fake fetch answers)
const assert = require('node:assert');
const { createRelay } = require('./server');
const SECRET = 'x'.repeat(32);
let seen = null;
const fakeFetch = async (url, init) => { seen = { url, init }; return { status: 200, headers: new Map([['content-type', 'application/json']]), text: async () => '{"candidates":[]}' }; };
fakeFetch.headers = null;
(async () => {
  const server = createRelay({ secret: SECRET, fetchFn: fakeFetch, log: { log() {} } }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const path = '/v1beta/models/gemini-3.5-flash-lite:generateContent';
  const post = (p, h) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: '{"contents":[]}' });
  assert.equal((await fetch(base + '/health')).status, 200);
  assert.equal((await post(path, { 'x-goog-api-key': 'k' })).status, 401, 'no secret');
  assert.equal((await post(path, { 'x-relay-secret': 'wrong', 'x-goog-api-key': 'k' })).status, 401, 'wrong secret');
  assert.equal((await post('/v1beta/files', { 'x-relay-secret': SECRET, 'x-goog-api-key': 'k' })).status, 404, 'other paths');
  assert.equal((await post(path, { 'x-relay-secret': SECRET })).status, 400, 'no key');
  const ok = await post(path, { 'x-relay-secret': SECRET, 'x-goog-api-key': 'k' });
  assert.equal(ok.status, 200); assert.equal(await ok.text(), '{"candidates":[]}');
  assert.equal(seen.url, 'https://generativelanguage.googleapis.com' + path);
  assert.equal(seen.init.headers['x-goog-api-key'], 'k');
  assert.ok(!('x-relay-secret' in seen.init.headers), 'the secret is not sent to Google');
  server.close();
  console.log('relay tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
