# EmberReady

EmberReady is a zero-login interactive prototype for home fire and wildfire readiness. It combines a synthetic defensible-space simulator, a transparent ignition exposure model, an accessible household evacuation estimator and a printable checklist.

## Run locally

```sh
npm start
```

Open the printed loopback URL. No account or network service is required after the files are present.

## Test

```sh
npm test
npm run test:browser
```

The browser smoke test uses Playwright. If the Chromium binary is missing, run `npx playwright install chromium` first.

## Safety boundary

All presets are synthetic. EmberReady is a planning and education prototype. It is not a fire engineering certification, an emergency prediction, a code compliance determination or a replacement for instructions from local officials.
