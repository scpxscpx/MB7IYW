import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const cacheEntries = new Map();
globalThis.caches = {
  default: {
    async match(request) {
      const cached = cacheEntries.get(request.url);
      return cached ? cached.clone() : undefined;
    },
    async put(request, response) {
      cacheEntries.set(request.url, response.clone());
    }
  }
};

const tleText = [
  'ISS (ZARYA)',
  '1 25544U 98067A   27001.53657735  .00006321  00000+0  11823-3 0  9990',
  '2 25544  51.6329  38.3162 0006337 191.1458 168.9392 15.50094557602501'
].join('\n');
let upstreamCalls = 0;
globalThis.fetch = async () => {
  upstreamCalls += 1;
  return new Response(tleText, { status: 200 });
};

const source = await readFile(new URL('./mb7iyw-proxy.js', import.meta.url), 'utf8');
const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const appOrigin = 'https://mb7iyw.szczepanik.uk';

async function invoke(path, options = {}) {
  const pending = [];
  const response = await worker.fetch(
    new Request(`https://worker.test${path}`, options),
    {},
    { waitUntil: promise => pending.push(promise) }
  );
  await Promise.all(pending);
  return response;
}

test('health endpoint reports ready and includes the allowed app origin', async () => {
  const response = await invoke('/', { headers: { Origin: appOrigin } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), appOrigin);
  assert.equal((await response.json()).status, 'ok');
});

test('TLE endpoint validates and caches the fixed ISS feed', async () => {
  const first = await invoke('/api/iss/tle', { headers: { Origin: appOrigin } });
  const data = await first.json();
  assert.equal(first.status, 200);
  assert.equal(data.noradId, 25544);
  assert.match(data.line1, /^1 25544U/);
  assert.match(data.line2, /^2 25544 /);
  assert.equal(upstreamCalls, 1);

  const second = await invoke('/api/iss/tle');
  assert.equal(second.status, 200);
  assert.equal((await second.json()).noradId, 25544);
  assert.equal(upstreamCalls, 1);
});

test('unknown origins, paths, and methods are rejected', async () => {
  const blocked = await invoke('/api/iss/tle', {
    headers: { Origin: 'https://attacker.example' }
  });
  assert.equal(blocked.status, 403);

  const unknown = await invoke('/proxy?url=https://example.com');
  assert.equal(unknown.status, 404);

  const method = await invoke('/api/iss/tle', { method: 'POST' });
  assert.equal(method.status, 405);
});

test('allowed CORS preflight is answered without contacting the upstream', async () => {
  const callsBefore = upstreamCalls;
  const response = await invoke('/api/iss/tle', {
    method: 'OPTIONS',
    headers: { Origin: appOrigin }
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), appOrigin);
  assert.equal(upstreamCalls, callsBefore);
});
