# MB7IYW VHF Operator Hub

A static, bilingual dashboard for the MB7IYW VHF gateway. It is hosted with GitHub Pages and has no build or package-install step.

## Run locally

Serve the repository over HTTP (rather than opening `index.html` directly), then open `http://localhost:8000`:

```sh
python3 -m http.server 8000
```

The page uses Leaflet from a CDN and calls public services for postcode and callsign lookups, maps, terrain elevation, ISS telemetry, and space weather. Those live panels require an internet connection and can be affected by third-party service availability.

## What it does

- Resolves callsigns, postcodes, Maidenhead locators, and place names, then plots a route and terrain profile.
- Accepts postcodes without a country prefix; the UK uses Postcodes.io, other and ambiguous postcodes use OpenStreetMap candidates.
- Shows model-based current weather for the selected station coordinates, including wind, cloud cover, precipitation, UV, temperature, and estimated air quality.
- Shows eight detailed, automatically refreshed weather tiles for the MB7IYW gateway location between the RF profile and maps, including apparent temperature, dew point, cloud layers, precipitation chance, AQI, and pressure.
- Estimates RF link conditions and 360-degree coverage from terrain data and the selected station settings.
- Displays ISS position, range, and inferred approach/recession, with next-pass predictions and Doppler estimates from CelesTrak TLE data through the Cloudflare Worker in `workers/`.
- Shows live weather and space-weather layers.
- Generates DTMF tones through the browser's audio output. It does not transmit directly over a radio.

## Interpreting estimates

RF coverage and path results are model-based estimates, not measured reception or a guarantee of contact. They depend on the terrain data, selected antenna and equipment settings, and propagation-model assumptions. The ISS direction indicator needs consecutive telemetry samples; its direction is intentionally unknown until a range trend is available.

Station weather is provided by Open-Meteo. The searched target and MB7IYW gateway weather both update every 15 minutes. Weather and air-quality values are model estimates for the target coordinates, not measurements from a sensor at the station.

The local `uk-nodes.json` file supplies reference CTCSS tones for matching UK repeater and gateway callsigns. Treat these tones as unverified directory data and confirm them with the station owner before programming a radio.

ISS pass times and Doppler offsets are estimates based on cached orbital elements and an ideal geometric horizon. They do not account for local obstructions and do not tune a radio automatically.
