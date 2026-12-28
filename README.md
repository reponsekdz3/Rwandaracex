# Discover Rwanda — immersive real-world exploration

Discover Rwanda is a browser-based geographic exploration experience for Kigali City and Rwanda's Northern, Southern, Eastern and Western Provinces. The primary world is a real-world geospatial scene, not a fictional race circuit.

## Real-world 3D rendering

- **CesiumJS 1.144** is the primary geographic renderer. It uses the ArcGIS World Elevation 3D service as the terrain provider and renders the globe as tessellated elevation geometry with terrain lighting and 1.3× vertical exaggeration. This is a terrain surface, not a Google Photorealistic 3D Tiles building mesh.
- **No Google Photorealistic 3D Tiles are requested.** The base terrain, movement coordinates and mapped GIS overlays are independent of Google's photogrammetry coverage and API key.
- **Rwanda GeoData road network** loads real road geometry for the visible viewport from the public ArcGIS service. OSM contributes additional mapped streets, footways, buildings and water where mapped. Requests are spatially bounded as the player moves.
- **NISR District Boundary 2022** supplies real administrative district polygons for Rwanda.
- **Optional Google Geocoding and Routes API** can resolve entered destinations and calculate driving, walking and two-wheeler journeys. The world itself does not need a Google Maps key to render terrain or accept free movement.
- **OpenStreetMap** supplies draped surface imagery and mapped road/building/water geometry; it is not a flat compatibility-mode fallback.

## Rwanda-wide administrative discovery, weather and terrain

- The map now has switchable **province, sector, cell and village boundary overlays**. These are requested by the current camera extent, not downloaded as a huge national GeoJSON file. Village boundaries are loaded only when the user enables that layer and zooms into a useful scale.
- The official Rwanda GeoHub village layer documents **14,823 villages**, each joined to its cell, sector, district and province. The official NISR open-data services document **2,148 cells** and **416 sectors**. The application can search a local administrative name through Google's Rwanda-restricted geocoder and then fall back to the official village gazetteer when Google has no match.
- Weather is requested for the player's current coordinates from Open-Meteo (temperature, feels-like temperature, humidity, precipitation, rain/showers, cloud cover, wind and WMO weather code). It refreshes periodically and after the player changes location. Humidity influences Cesium atmospheric fog; reported precipitation drives a lightweight rain overlay. Weather values are forecast-model grid estimates, not street-level weather-station measurements.
- The hardware renderer uses Cesium's ArcGIS World Elevation 3D terrain provider as its primary terrain source, with real globe lighting and time progression. Rwanda's separate **10 m National Land Authority DEM** is documented as a higher-resolution national source for a future locally hosted terrain package; the raw GeoTIFF is not silently represented as already converted into a live Cesium terrain service.
- These data services are streamed as geographic overlays; they do not imply that every village has surveyed footpaths, road centerlines, 3D buildings or street-level imagery.

### Geographic data sources and attribution

- Rwanda Space Agency GeoHub village boundaries (14,823 Umudugudu polygons): https://gh.space.gov.rw/server/rest/services/Admin_Boundaries/MapServer/4 — metadata lists non-commercial use and attribution requirements. Obtain written permission before using this village layer in a commercial release or redistributing its data.
- NISR cell boundaries (2022 open data): https://gis-server.statistics.gov.rw/server/rest/services/Hosted/Cell_Boundary_2022__Open_Data_/FeatureServer/2
- NISR sector boundaries: https://gis-server.statistics.gov.rw/server/rest/services/Hosted/Sector_Boundary__Open_Data_/FeatureServer/1
- Rwanda Space Agency topographic basemap and province boundaries: https://portal.space.gov.rw/server/rest/services/Hosted/Topographic_Basemap/MapServer
- ArcGIS World Elevation 3D terrain service: https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer
- Rwanda 10 m DEM (NLA / WASAC; CC BY 4.0): https://wasac-data.water-gis.com/dem/Rwanda_DEM-10m-ARD.cog.tif
- Open-Meteo current weather API: https://open-meteo.com/

## Streets, buildings, water and ambient world activity

- **Street-level road geometry and buildings:** at close zoom, the scene requests OpenStreetMap highway ways and mapped building polygons for the current Rwanda viewport, including residential streets, tertiary roads, paths, footways and tracks where mapped. It streams a bounded viewport and refreshes as the player moves; it does not attempt to download every national street or building into the phone at once. OpenStreetMap is community-maintained, so completeness varies by location and its ODbL attribution/share-alike terms apply.
- **Kigali building footprints:** the World Bank SPARC pilot ArcGIS layer provides 656,853 AI-derived footprints across Gasabo, Kicukiro and Nyarugenge. The app requests footprints for a small visible Kigali extent and extrudes only records with an available estimated height/floor count. Missing heights remain unextruded rather than being presented as surveyed measurements.
- **Mapped buildings outside Kigali:** close-up viewports request actual OpenStreetMap `building=*` closed-way geometries alongside roads and water from Overpass. Footprints render as real mapped polygons; only explicit `height` or `building:levels` tags produce extrusion. Untagged heights remain flat instead of inventing a building height. OSM coverage varies substantially between towns and rural villages, so this is not a complete national building census. The Rwanda Space Agency `Building_Footprint` layer was inspected and is point geometry, not building polygons, so it is deliberately not used as a house-footprint source.
- **Water:** mapped OSM water polygons and river/stream ways are rendered as water geometry. Cesium's animated Water material is used when available, with a translucent mapped-water fallback.
- **Ambient movement:** generic animated 3D pedestrian and vehicle actors move along mapped OSM paths/roads inside the loaded viewport. These are simulated ambient agents, not tracked real people, live traffic feeds, or representations of identifiable residents.
- **Rain / wet-road response:** current precipitation changes the appearance of the streamed road overlay with a brighter, broader sheen approximation. It is not a physically based reflection or puddle simulation.
- **Coverage honesty:** outside the Kigali SPARC pilot, OSM building outlines appear only where contributors mapped building polygons. Do not infer a building exists from a procedural placeholder. National street coverage depends on OpenStreetMap and official road layers, and unmapped footpaths/private roads may be absent.

### Additional source attribution

- Kigali AI-derived building footprints (World Bank SPARC pilot): https://services7.arcgis.com/htgaiKX6RV2DDGgK/ArcGIS/rest/services/Kigali_Building_Use__Parcels_Zoning/FeatureServer/0 — 656,853 footprints; predicted use and partial estimated height/floor attributes. <https://www.worldbank.org/> and dataset service attribution must be retained.
- OpenStreetMap roads, paths and mapped water: https://www.openstreetmap.org/copyright — ODbL attribution and share-alike requirements apply.
- Khronos glTF CesiumMan sample for animated generic pedestrian actor: https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CesiumMan — Apache-2.0 sample asset.

## Explore modes

- First-person walking and running.
- Moto taxi / two-wheeler mode.
- Car mode.
- Minibus mode.
- Browser geolocation is opt-in through the location button.
- Destination search is restricted to Rwanda; journeys are calculated by Google Routes and drawn on the geographic world.
- Mobile touch direction controls and desktop WASD/arrow controls.

The current player vehicles use public-domain CC0 GLB models from 3DAssets.dev:
- SUV: https://cdn.3dassets.dev/assets/32518/v1/model.glb
- Motorcycle: https://cdn.3dassets.dev/assets/18683/v1/model.glb
- Minibus: https://cdn.3dassets.dev/assets/32521/v1/model.glb

These are generic vehicle assets, not official manufacturer-branded models or exact Rwanda taxi fleet scans. Their CC0 listings are documented on 3DAssets.dev.

## Optional Google services (navigation and place search)

The 3D world does **not** require a Google API key. To enable destination autocomplete, geocoding, Google Routes journeys, nearby Google Places and the Street View preview, set `VITE_GOOGLE_MAPS_API_KEY` in `.env.local` or your deployment environment. Never commit a real key.

Enable only the APIs used by your deployment:
1. Maps JavaScript API
2. Geocoding API
3. Routes API
4. Places API (New)
5. Street View Static / JavaScript library access as required by your configured project

Restrict the browser key by HTTP referrer and API. Keep project quotas and billing limits. Route/geocoding/place requests are made only when the user explicitly invokes those features. Two-wheeler route requests can have different billing from standard driving/walking requests; configure budgets and quotas in Google Cloud Console.

## Rwanda geographic coverage and limitations

Rwanda's terrain relief is rendered across the globe from real elevation services; the finer detail available depends on terrain service resolution and network delivery. Roads, buildings and footpaths are separate mapped vector data and vary in completeness between towns and rural areas. There is no complete open national 3D house/building model in this project, so unmapped private roads, new construction, building interiors and village paths are not fabricated.

## Performance and browser compatibility

- The immersive geographic world opens as the primary app experience.
- On browsers with WebGL, CesiumJS renders the terrain, vector GIS and animated entities.
- If WebGL context creation fails, the app switches to `RwandaSoftwareWorld`: a CPU perspective renderer that turns real Terrarium elevation PNGs into a shaded, perspective-projected 3D terrain mesh. This is still a 3D scene, not a 2D map fallback.
- The software renderer decodes Terrarium elevation using `(R * 256 + G + B / 256) - 32768` metres and loads a moving 5×5 tile patch around the player's location. Close view uses terrain zoom 14; aerial view uses zoom 9. Tile data is cached in memory while the page is running.
- Both renderers share player coordinates, WASD/arrow controls, travel modes, route geometry and the weather display. The CPU renderer uses lower mesh detail and frame rate to remain usable without WebGL; it is not visually equivalent to a high-end GPU renderer.
- The control panel collapses on mobile, uses touch direction controls and safe-area-aware bottom controls. Both renderers observe screen/container resizing.
- Rwanda roads and buildings are fetched by visible geographic extent; the app does not download every national feature onto a phone at once.
- Vehicle GLB assets and animated pedestrian assets are requested only where used. Real device performance depends on CPU/GPU, memory, browser, thermal state, network and data coverage.

## Run locally

Requirements: Node.js 20.19+ or 22.12+, Bun or npm. WebGL is recommended; browsers without a WebGL context use the CPU-rendered 3D terrain mode.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

```bash
npm run lint
npm run build
npm run preview
```

## Data and terms

- ArcGIS World Elevation 3D terrain service: https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer
- Cesium ArcGIS elevation terrain provider: https://cesium.com/learn/cesiumjs/ref-doc/ArcGISTiledElevationTerrainProvider.html
- AWS Terrain Tiles (Mapzen Terrarium elevation data): https://registry.opendata.aws/terrain-tiles/
- Mapzen Terrain Tiles format and decoding: https://www.mapzen.com/blog/terrain-tile-service/
- Mapzen/Terrain Tiles attribution and license: https://github.com/tilezen/joerd/blob/master/docs/attribution.md
- Google Routes two-wheeler coverage: https://developers.google.com/maps/documentation/routes/coverage-two-wheeled
- Google Maps country coverage: https://developers.google.com/maps/coverage
- Rwanda GeoData road network: https://geodata.rw/server/rest/services/basemap/Road_network/MapServer/0
- NISR open geospatial data: https://geospatial-open-data-site-nisrgis.hub.arcgis.com/
- Rwanda Space Agency geospatial portal: https://geospatial.space.gov.rw/
- CC0 vehicle assets: https://3dassets.dev/

Respect ArcGIS, AWS Terrain Tiles / Mapzen, Google Maps Platform (when optional navigation services are enabled), GeoData Rwanda, NISR, OpenStreetMap and asset-provider license, attribution, caching and redistribution requirements. Do not scrape or bulk-cache restricted map tiles.
