# Rwanda Racing X — Rwanda Open-World Driving Game

Rwanda Racing X is a browser-based 3D driving and exploration game built with React, TypeScript, Three.js and Vite. The current game includes a real-time vehicle simulation, race AI, on-foot movement, weather/time-of-day systems, a garage, and a Rwanda atlas.

## Run locally

Requirements: Node.js 20.19+ or 22.12+, npm, and a modern browser with WebGL2.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

Production build:

```bash
npm run build
npm run preview
```

Type check:

```bash
npm run lint
```

## Google Maps configuration

Set `VITE_GOOGLE_MAPS_API_KEY` in `.env.local`. Enable the Maps JavaScript API, Places API (New), Routes API and Elevation API in the same Google Cloud project. Restrict the key by HTTP referrer and API. Google Maps Platform usage may incur billing; configure quotas and budget alerts before public deployment.

The game still starts without a Google Maps key. The interactive Google Atlas and Google-provided live place/route/elevation features require the key.

## Rwanda geospatial data

The Rwanda Atlas now overlays real GIS road geometry for the visible map extent and official administrative district boundaries:

- **Road network:** GeoData Rwanda road network ArcGIS MapServer. The layer classifies national roads, district road class 1, district road class 2 and other roads. The map requests only the visible bounding box and caches recently visited extents in memory.
- **District boundaries:** National Institute of Statistics of Rwanda (NISR), District Boundary 2022 FeatureServer. The layer includes the province and district attributes and represents Rwanda's 30 districts across Kigali City and the four provinces.
- **Live destination coordinates and driving routes:** Google Places API (New) and Routes API, when a valid restricted key is configured.
- **Terrain elevation:** Google Elevation API, cached locally per game destination after the player requests a terrain sync.

Data service references:
- https://geodata.rw/server/rest/services/basemap/Road_network/MapServer/0
- https://gis-server.statistics.gov.rw/server/rest/services/Hosted/District_Boundary_2022/FeatureServer/0
- https://geospatial-open-data-site-nisrgis.hub.arcgis.com/

The road layer is loaded on demand for the current map viewport (zoom 8+); it is not a downloadable, offline national street database. The official district service supplies district polygons; it does not imply that every village, cell, building, or address is already represented in the 3D scene.

## Important accuracy and production notes

- The 3D driving circuits and scenic world dressing are currently authored game environments. They are not yet a 1:1 photogrammetric reconstruction of all Rwanda roads, buildings or terrain.
- The atlas uses real service geometry where those services return data. External map/elevation features require their respective services, network access and valid credentials.
- Do not publish a Google Maps key in source control. Use a restricted browser key and server-side credentials for any future privileged APIs.
- Public GIS services can change, throttle requests or become unavailable. The game degrades gracefully and keeps the 3D driving simulation playable.
- Before commercial release, verify each provider's terms, attribution requirements, caching rules, coverage, and redistribution rights. Do not scrape or bulk-cache data outside provider terms.

## Performance

The renderer uses a high-performance WebGL context, a capped device pixel ratio, instanced environment meshes and a reduced-effects path when software rendering is detected. Test on real target devices; visual quality and frame rate vary by GPU, browser, thermal state and screen resolution.

## Stack

- React 19 + TypeScript
- Vite 8
- Three.js WebGL renderer
- Google Maps JavaScript API via `@vis.gl/react-google-maps`
- Tailwind CSS 4
