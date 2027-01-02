const ALLOWED_ORIGINS = new Set([
  'https://mb7iyw.szczepanik.uk',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
  'http://localhost:8765',
  'http://127.0.0.1:8765'
]);

const TLE_URL = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
const CACHE_TTL_SECONDS = 3600;
const UPSTREAM_TIMEOUT_MS = 8000;

function jsonResponse(data, status, origin, cacheControl = 'no-store') {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Vary': 'Origin'
  });

  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
  }

  return new Response(JSON.stringify(data), { status, headers });
}

function corsPreflight(origin) {
  const headers = new Headers({
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  });
  if (origin) headers.set('Access-Control-Allow-Origin', origin);
  return new Response(null, { status: 204, headers });
}

function parseTle(text) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const line1Index = lines.findIndex(line => /^1 25544U/.test(line));
  const line2Index = lines.findIndex(line => /^2 25544 /.test(line));

  if (line1Index < 0 || line2Index < 0) return null;

  const line1 = lines[line1Index];
  const line2 = lines[line2Index];
  if (line1.length !== 69 || line2.length !== 69) return null;

  return {
    satellite: lines.slice(0, line1Index).find(line => !/^[12]\s/.test(line)) || 'ISS',
    noradId: 25544,
    line1,
    line2,
    fetchedAt: new Date().toISOString(),
    source: 'CelesTrak'
  };
}

export default {
  async fetch(request, _env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ error: 'origin_not_allowed' }, 403, null);
    }

    if (request.method === 'OPTIONS') {
      if (url.pathname !== '/api/iss/tle' || url.search) {
        return jsonResponse({ error: 'not_found' }, 404, origin);
      }
      return corsPreflight(origin);
    }
    if (request.method !== 'GET') {
      const response = jsonResponse({ error: 'method_not_allowed' }, 405, origin);
      response.headers.set('Allow', 'GET, OPTIONS');
      return response;
    }

    if (url.pathname === '/' && !url.search) {
      return jsonResponse({
        service: 'MB7IYW ISS data proxy',
        status: 'ok',
        routes: ['/api/iss/tle']
      }, 200, origin);
    }

    if (url.pathname !== '/api/iss/tle' || url.search) {
      return jsonResponse({ error: 'not_found' }, 404, origin);
    }

    const cacheKey = new Request(`${url.origin}/api/iss/tle`);
    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) {
      return jsonResponse(await cached.json(), 200, origin, 'public, max-age=900');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    let upstream;
    try {
      upstream = await fetch(TLE_URL, {
        headers: { Accept: 'text/plain' },
        signal: controller.signal
      });
    } catch (error) {
      console.error('CelesTrak request failed:', error);
      return jsonResponse({ error: 'upstream_unavailable' }, 502, origin);
    } finally {
      clearTimeout(timeout);
    }

    if (!upstream.ok) {
      console.error('CelesTrak returned HTTP', upstream.status);
      return jsonResponse({ error: 'upstream_unavailable' }, 502, origin);
    }

    const tle = parseTle(await upstream.text());
    if (!tle) {
      console.error('CelesTrak returned an invalid ISS TLE.');
      return jsonResponse({ error: 'invalid_upstream_data' }, 502, origin);
    }

    const cachedResponse = new Response(JSON.stringify(tle), {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`
      }
    });
    ctx.waitUntil(cache.put(cacheKey, cachedResponse));

    return jsonResponse(tle, 200, origin, 'public, max-age=900');
  }
};
