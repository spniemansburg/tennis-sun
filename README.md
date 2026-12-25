# Court Sun

**Court Sun** is a 3D tennis court sun-path, shadow, and serve-glare tracker. LTC Plaswijck '62 at Plaswijcklaan 56, Rotterdam is preloaded.

The scene follows the sun through the day: a live sun arc, June and December reference arcs, a compass ring, and shadows from surrounding buildings, trees, and court fences. An OpenStreetMap ground overlay sits under the club so the courts can be checked against the real streets, water, and buildings. A date slider runs through the year, and the time slider track turns dark at night, warm at sunrise and sunset, and bright while the sun is up. Each court and both serving ends get a Serve Comfort Score. Right-handers are scored for the sun on the left; left-handers flip that preference. A serve that looks into the sun loses the most points.

## Local setup

```bash
npm install
npm run dev
npm run build
```

`npm run dev` starts the Vite development server. `npm run build` type-checks the app and writes a production bundle to `dist/`. Preview that bundle with `npm run preview`.

No API keys are required. Place search uses OpenStreetMap Nominatim, and custom locations load nearby buildings from Overpass.

## Data

- Club outline, buildings, trees, and woods come from the OpenStreetMap extract around Plaswijcklaan 56.
- The 11 Smashcourt courts follow the aerial layout: six courts on the northwest bank run southwest–northeast, and five courts on the southeast bank run northwest–southeast. Court centers are fitted to the PDOK aerial court lines and checked against the OpenStreetMap club footprint.
- The ground overlay uses OpenStreetMap raster tiles, resampled onto the local east/north plane around the club origin.
- Court lines use ITF doubles dimensions, 23.77 m by 10.97 m.

Map data © OpenStreetMap contributors.
