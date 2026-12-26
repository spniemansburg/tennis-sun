# Court Sun

**Court Sun** is a 3D tennis court sun-path, shadow, and serve-glare tracker. LTC Plaswijck '62 at Plaswijcklaan 56, Rotterdam is preloaded.

The scene follows the sun through the day: a live sun arc, June and December reference arcs, a compass ring, and shadows from surrounding buildings, trees, and court fences. A ground-layer switcher shows Satellite, OSM, or Off, and starts on Satellite. Inside the Netherlands the satellite layer uses PDOK Luchtfoto Actueel HR; elsewhere it uses Esri World Imagery. On a phone, the court map stays in view: a compact bottom dock steps the date and scrubs the sun-path time slider, More holds handedness, ground layer, season presets, and playback, and Best courts opens as a bottom sheet. The time slider track turns dark at night, warm at sunrise and sunset, and bright while the sun is up. Each court and both serving ends get a Serve Comfort Score. Right-handers are scored for the sun on the left; left-handers flip that preference. A serve that looks into the sun loses the most points.

## Local setup

```bash
npm install
npm run dev
npm run build
```

`npm run dev` starts the Vite development server. `npm run build` type-checks the app and writes a production bundle to `dist/`. Preview that bundle with `npm run preview`.

No API keys are required. Place search uses OpenStreetMap Nominatim, custom locations load nearby buildings from Overpass, and the ground layers use public PDOK, Esri, and OpenStreetMap tiles.

## Data

- Club outline, buildings, trees, and woods come from the OpenStreetMap extract around Plaswijcklaan 56.
- The 11 Smashcourt courts follow the PDOK aerial layout: courts 7–8 sit on the far northwest pair, courts 1–4 on the main northwest bank, court 5 is the centre court north of the clubhouse, and courts 11, 10, 9, and 6 sit on the southeast bank. The northwest banks run southwest–northeast; the centre court and southeast bank run northwest–southeast. Court centers, bearings, and the 23.77 m by 10.97 m lines were fitted to the painted court lines on the 8 cm orthophoto.
- The satellite layer uses PDOK Luchtfoto Actueel HR in the Netherlands and Esri World Imagery elsewhere. The OSM layer uses OpenStreetMap raster tiles. Both are resampled onto the local east/north plane around the club origin.

Map data © OpenStreetMap contributors. Aerial imagery © Kadaster / PDOK, and © Esri, Maxar, Earthstar Geographics, and the GIS User Community.
