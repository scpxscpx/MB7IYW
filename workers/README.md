# MB7IYW Cloudflare Worker

`mb7iyw-proxy.js` exposes a small, fixed proxy for the ISS two-line element (TLE) feed from CelesTrak. It is not a general-purpose URL proxy and does not need API credentials.

## Deploy from the Cloudflare dashboard

1. Open **Workers & Pages** and select the `mb7iyw` Worker.
2. Open **Edit code**.
3. Replace the Hello World script with the complete contents of `workers/mb7iyw-proxy.js`.
4. Select **Deploy**.
5. Verify the root URL returns JSON with `"status":"ok"` and `/api/iss/tle` returns the ISS TLE JSON.

The Worker allows browser requests from `https://mb7iyw.szczepanik.uk` and local HTTP development on ports 8000 and 8765. Add another exact origin to `ALLOWED_ORIGINS` before using a different preview URL.

Only `GET /api/iss/tle` is proxied, to a fixed CelesTrak URL. Successful results are edge-cached for one hour. CORS is a browser restriction, not authentication; the endpoint contains only public orbital data.
