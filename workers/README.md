# MB7IYW Cloudflare Worker

`mb7iyw-proxy.js` exposes fixed proxies for ISS two-line elements (CelesTrak, with an AMSAT fallback) and the APRS.fi location endpoint for explicitly supplied callsigns. It is not a general-purpose URL proxy.

## Deploy from the Cloudflare dashboard

1. Open **Workers & Pages** and select the `mb7iyw` Worker.
2. Open **Edit code**.
3. Replace the Hello World script with the complete contents of `workers/mb7iyw-proxy.js`.
4. Select **Deploy**.
5. To enable APRS, obtain permission from APRS.fi, then add `APRS_FI_API_KEY` under **Settings → Variables and Secrets → Secret**. Do not put this key in `index.html` or a plain Worker variable.
6. Verify the root URL returns JSON with `"status":"ok"`, `/api/iss/tle` returns the ISS TLE JSON, and `/api/aprs/loc?callsigns=MB7IYW` returns a configured response.

The Worker allows browser requests from `https://mb7iyw.szczepanik.uk` and local HTTP development on ports 8000 and 8765. Add another exact origin to `ALLOWED_ORIGINS` before using a different preview URL.

`/api/iss/tle` tries CelesTrak first, then the public AMSAT `nasa.all` TLE feed if the primary source is unavailable; successful results are edge-cached for one hour. `/api/aprs/loc` accepts up to 20 explicit callsigns, sends only those callsigns to APRS.fi, and edge-caches successful results briefly. CORS is a browser restriction, not authentication. APRS.fi terms and usage limits apply; contact APRS.fi before distributing an app that uses one shared API key.
