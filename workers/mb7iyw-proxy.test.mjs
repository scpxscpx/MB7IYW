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
let celestrakCalls = 0;
let amsatCalls = 0;
let aprsUpstreamCalls = 0;
let aprsUserAgent = '';
globalThis.fetch = async (input, options = {}) => {
  const url = input instanceof URL
    ? input
    : new URL(typeof input === 'string' ? input : input.url);
  if (url.hostname === 'api.aprs.fi') {
    aprsUpstreamCalls += 1;
    aprsUserAgent = options.headers?.['User-Agent'] || '';
    return new Response(JSON.stringify({
      result: 'ok',
      entries: [
        { name: 'M7TEST', lat: '53.6', lng: '-1.4', lasttime: '1700000000', symbol: '/>', comment: 'test'.repeat(60) },
        { name: 'BROKEN', lat: 'not-a-coordinate', lng: '0', lasttime: '0' }
      ]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (url.hostname === 'celestrak.org') {
    upstreamCalls += 1;
    celestrakCalls += 1;
    return new Response('upstream unavailable', { status: 500 });
  }
  if (url.hostname === 'www.amsat.org') {
    upstreamCalls += 1;
    amsatCalls += 1;
    return new Response(tleText, { status: 200 });
  }
  upstreamCalls += 1;
  return new Response(tleText, { status: 200 });
};

const source = await readFile(new URL('./mb7iyw-proxy.js', import.meta.url), 'utf8');
const { default: worker } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const appOrigin = 'https://mb7iyw.szczepanik.uk';

async function invoke(path, options = {}, env = {}) {
  const pending = [];
  const response = await worker.fetch(
    new Request(`https://worker.test${path}`, options),
    env,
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
  assert.equal(data.source, 'AMSAT');
  assert.ok(Number.isFinite(Date.parse(data.epoch)));
  assert.equal(celestrakCalls, 1);
  assert.equal(amsatCalls, 1);
  assert.equal(upstreamCalls, 2);

  const second = await invoke('/api/iss/tle');
  assert.equal(second.status, 200);
  assert.equal((await second.json()).noradId, 25544);
  assert.equal(upstreamCalls, 2);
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

test('APRS CORS preflight accepts the callsign query string', async () => {
  const callsBefore = aprsUpstreamCalls;
  const response = await invoke('/api/aprs/loc?callsigns=M7TEST', {
    method: 'OPTIONS',
    headers: { Origin: appOrigin }
  });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), appOrigin);
  assert.equal(aprsUpstreamCalls, callsBefore);
});

test('APRS endpoint requires its Worker secret and validates explicit callsigns', async () => {
  const missingSecret = await invoke('/api/aprs/loc?callsigns=M7TEST');
  assert.equal(missingSecret.status, 503);
  assert.equal((await missingSecret.json()).error, 'aprs_not_configured');

  const invalid = await invoke('/api/aprs/loc?callsigns=not-a-callsign', {}, {
    APRS_FI_API_KEY: 'test-secret'
  });
  assert.equal(invalid.status, 400);
  assert.equal(aprsUpstreamCalls, 0);
});

test('APRS endpoint returns sanitized location data and caches the result', async () => {
  const env = { APRS_FI_API_KEY: 'test-secret' };
  const first = await invoke('/api/aprs/loc?callsigns=M7TEST', {}, env);
  const data = await first.json();
  assert.equal(first.status, 200);
  assert.equal(data.source, 'aprs.fi');
  assert.equal(data.entries.length, 1);
  assert.deepEqual(data.entries[0], {
    name: 'M7TEST',
    lat: 53.6,
    lng: -1.4,
    lasttime: 1700000000,
    symbol: '/>',
    comment: 'test'.repeat(45)
  });
  assert.equal(aprsUpstreamCalls, 1);
  assert.equal(aprsUserAgent, 'MB7IYW-VHF-Dashboard/15.0.0 (+https://mb7iyw.szczepanik.uk/)');

  const second = await invoke('/api/aprs/loc?callsigns=M7TEST', {}, env);
  assert.equal(second.status, 200);
  assert.equal((await second.json()).entries.length, 1);
  assert.equal(aprsUpstreamCalls, 1);
});
