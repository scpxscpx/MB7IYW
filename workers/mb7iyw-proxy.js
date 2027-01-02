const ALLOWED_ORIGINS = new Set([
  'https://mb7iyw.szczepanik.uk',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
  'http://localhost:8765',
  'http://127.0.0.1:8765'
]);

const TLE_SOURCES = [
  { name: 'CelesTrak', url: 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE' },
  { name: 'AMSAT', url: 'https://www.amsat.org/tle/current/nasa.all' }
];
const CACHE_TTL_SECONDS = 3600;
const UPSTREAM_TIMEOUT_MS = 5000;
const APRS_CACHE_TTL_SECONDS = 120;
const APRS_UPSTREAM_TIMEOUT_MS = 5000;
const APRS_CALLSIGN_PATTERN = /^[A-Z0-9]{1,3}\d[A-Z0-9]{1,4}(?:-\d{1,2})?$/;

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

function parseAprsCallsigns(raw) {
  if (typeof raw !== 'string' || raw.length > 160) return null;
  const names = raw.split(',').map(name => name.trim().toUpperCase());
  if (!names.length || names.length > 20 || names.some(name => !APRS_CALLSIGN_PATTERN.test(name))) return null;
  return [...new Set(names)].sort();
}

function parseTle(text, source) {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const line1Index = lines.findIndex(line => /^1 25544U/.test(line));
  const line2Index = lines.findIndex(line => /^2 25544 /.test(line));

  if (line1Index < 0 || line2Index < 0) return null;

  const line1 = lines[line1Index];
  const line2 = lines[line2Index];
  if (line1.length !== 69 || line2.length !== 69) return null;
  const epochYearPart = Number(line1.slice(18, 20));
  const epochDay = Number(line1.slice(20, 32));
  if (!Number.isInteger(epochYearPart) || !Number.isFinite(epochDay) || epochDay < 1 || epochDay >= 367) return null;
  const epochYear = epochYearPart >= 57 ? 1900 + epochYearPart : 2000 + epochYearPart;
  const epoch = new Date(Date.UTC(epochYear, 0, 1) + (epochDay - 1) * 86400000).toISOString();

  return {
    satellite: lines.slice(0, line1Index).find(line => !/^[12]\s/.test(line)) || 'ISS',
    noradId: 25544,
    line1,
    line2,
    epoch,
    fetchedAt: new Date().toISOString(),
    source
  };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ error: 'origin_not_allowed' }, 403, null);
    }

    if (request.method === 'OPTIONS') {
      if (!['/api/iss/tle', '/api/aprs/loc'].includes(url.pathname) ||
          (url.pathname === '/api/iss/tle' && url.search)) {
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
        routes: ['/api/iss/tle', '/api/aprs/loc']
      }, 200, origin);
    }

    if (url.pathname === '/api/aprs/loc') {
      if ([...url.searchParams.keys()].some(key => key !== 'callsigns')) {
        return jsonResponse({ error: 'invalid_query' }, 400, origin);
      }
      const callsigns = parseAprsCallsigns(url.searchParams.get('callsigns'));
      if (!callsigns) return jsonResponse({ error: 'invalid_callsigns' }, 400, origin);
      if (typeof env.APRS_FI_API_KEY !== 'string' || !env.APRS_FI_API_KEY.trim()) {
        return jsonResponse({ error: 'aprs_not_configured' }, 503, origin);
      }

      const cacheKey = new Request(`${url.origin}/api/aprs/loc?callsigns=${encodeURIComponent(callsigns.join(','))}`);
      const cache = caches.default;
      const cached = await cache.match(cacheKey);
      if (cached) return jsonResponse(await cached.json(), 200, origin, 'public, max-age=60');

      const upstreamUrl = new URL('https://api.aprs.fi/api/get');
      upstreamUrl.searchParams.set('name', callsigns.join(','));
      upstreamUrl.searchParams.set('what', 'loc');
      upstreamUrl.searchParams.set('apikey', env.APRS_FI_API_KEY.trim());
      upstreamUrl.searchParams.set('format', 'json');

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), APRS_UPSTREAM_TIMEOUT_MS);
      let upstream;
      try {
        upstream = await fetch(upstreamUrl, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'MB7IYW-VHF-Dashboard/15.0.0 (+https://mb7iyw.szczepanik.uk/)'
          },
          signal: controller.signal
        });
      } catch {
        console.error('APRS.fi request failed.');
        return jsonResponse({ error: 'upstream_unavailable' }, 502, origin);
      } finally {
        clearTimeout(timeout);
      }

      if (!upstream.ok) {
        console.error('APRS.fi returned HTTP', upstream.status);
        return jsonResponse({ error: 'upstream_unavailable' }, 502, origin);
      }

      let sourceData;
      try {
        sourceData = await upstream.json();
      } catch (error) {
        console.error('APRS.fi returned invalid JSON:', error);
        return jsonResponse({ error: 'invalid_upstream_data' }, 502, origin);
      }
      if (sourceData?.result !== 'ok' || !Array.isArray(sourceData.entries)) {
        console.error('APRS.fi returned an unsuccessful location query.');
        return jsonResponse({ error: 'upstream_unavailable' }, 502, origin);
      }

      const entries = sourceData.entries.map(entry => ({
        name: typeof entry.name === 'string' ? entry.name : '',
        lat: Number(entry.lat),
        lng: Number(entry.lng),
        lasttime: Number(entry.lasttime),
        symbol: typeof entry.symbol === 'string' ? entry.symbol : '',
        comment: typeof entry.comment === 'string' ? entry.comment.slice(0, 180) : ''
      })).filter(entry =>
        entry.name && Number.isFinite(entry.lat) && entry.lat >= -90 && entry.lat <= 90 &&
        Number.isFinite(entry.lng) && entry.lng >= -180 && entry.lng <= 180 &&
        Number.isFinite(entry.lasttime)
      );
      const data = {
        source: 'aprs.fi',
        fetchedAt: new Date().toISOString(),
        entries
      };
      const cachedResponse = new Response(JSON.stringify(data), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${APRS_CACHE_TTL_SECONDS}`
        }
      });
      ctx.waitUntil(cache.put(cacheKey, cachedResponse));
      return jsonResponse(data, 200, origin, 'public, max-age=60');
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

    let tle = null;
    for (const source of TLE_SOURCES) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
      let upstream;
      try {
        upstream = await fetch(source.url, {
          headers: { Accept: 'text/plain' },
          signal: controller.signal
        });
      } catch {
        console.warn(source.name + ' TLE request failed.');
        continue;
      } finally {
        clearTimeout(timeout);
      }

      if (!upstream.ok) {
        console.warn(source.name + ' returned HTTP', upstream.status);
        continue;
      }
      tle = parseTle(await upstream.text(), source.name);
      if (tle) break;
      console.warn(source.name + ' returned an invalid ISS TLE.');
    }

    if (!tle) {
      console.error('All ISS TLE sources failed.');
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
