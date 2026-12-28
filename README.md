# Discover Rwanda — immersive real-world exploration

Discover Rwanda is a browser-based geographic exploration experience for Kigali City and Rwanda's Northern, Southern, Eastern and Western Provinces. The primary world is a real-world geospatial scene, not a fictional race circuit.

## Real-world rendering

- **CesiumJS 1.144** is the geospatial renderer. It streams Google Maps Platform Photorealistic 3D Tiles through the official Cesium Google 3D Tiles integration when the configured Google key has Map Tiles API access.
- **Google Photorealistic 3D Tiles** provide the real 3D surface/building mesh only where Google's current imagery coverage contains it. Google documents global terrain coverage but limited 3D surface coverage; the experience must never claim that every building in Rwanda has photogrammetric geometry.
- **Rwanda GeoData road network** loads real road geometry for the current visible viewport from the public ArcGIS service. Requests are spatially bounded and refreshed only when the player moves to a new map extent.
- **NISR District Boundary 2022** supplies real administrative district polygons for Rwanda.
- **Google Geocoding and Routes API** resolve user-entered destinations and calculate real driving, walking and two-wheeler journeys. Rwanda is listed by Google as supported for two-wheeled vehicle routes.
- **OpenStreetMap** is used as a visible fallback basemap only when Google Photorealistic 3D Tiles cannot be initialized. OSM attribution is displayed when that fallback is used.

## Rwanda-wide administrative discovery, weather and terrain

- The map now has switchable **province, sector, cell and village boundary overlays**. These are requested by the current camera extent, not downloaded as a huge national GeoJSON file. Village boundaries are loaded only when the user enables that layer and zooms into a useful scale.
- The official Rwanda GeoHub village layer documents **14,823 villages**, each joined to its cell, sector, district and province. The official NISR open-data services document **2,148 cells** and **416 sectors**. The application can search a local administrative name through Google's Rwanda-restricted geocoder and then fall back to the official village gazetteer when Google has no match.
- Weather is requested for the player's current coordinates from Open-Meteo (temperature, feels-like temperature, humidity, precipitation, rain/showers, cloud cover, wind and WMO weather code). It refreshes periodically and after the player changes location. Humidity influences Cesium atmospheric fog; reported precipitation drives a lightweight rain overlay. Weather values are forecast-model grid estimates, not street-level weather-station measurements.
- The globe uses Cesium's ArcGIS World Elevation 3D terrain provider as its terrain fallback, with real globe lighting and time progression. Rwanda's separate **10 m National Land Authority DEM** is a documented source for a future locally tiled terrain package; the raw GeoTIFF is not silently represented as already converted into a Cesium terrain service. Google Photorealistic 3D Tiles remain the preferred detailed building/surface layer where coverage exists.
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
- **Rain / wet-road response:** current precipitation changes the appearance of the streamed road overlay with a brighter, broader specular-style sheen. This is a real-time visual approximation; it is not a physically based reflection of every Google 3D building or a puddle simulation. Google Photorealistic 3D Tiles own their surface materials and are not modified by this overlay.
- **Coverage honesty:** detailed photographic building surfaces appear only where Google's photorealistic tiles cover the location. Outside Kigali, OSM building outlines appear only where contributors mapped building polygons. Do not infer a building exists from a procedural placeholder. National street coverage depends on OpenStreetMap and official road layers, and unmapped footpaths/private roads may be absent.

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

## Google Maps configuration

Use the existing `VITE_GOOGLE_MAPS_API_KEY` in `.env.local` or the deployment environment. Never commit a real key.

Enable these APIs on the same Google Cloud project:
1. Maps JavaScript API
2. Map Tiles API (Photorealistic 3D Tiles)
3. Geocoding API
4. Routes API

Restrict the browser key by HTTP referrer and API. Keep the existing project's quota and billing limits; this code does not raise quotas or create a new Google Cloud project. Google 3D Tiles are requested only when the user opens the real-world explorer. Cesium's Google integration manages a 3D tiles session; Google documents that one root tileset request provides a session for at least three hours. Route/geocoding requests are made only when the user explicitly searches for a destination. Two-wheeler route requests are billed at a higher rate than standard route requests, so the game never requests them automatically. Configure daily quotas and budget alerts in Google Cloud Console.

If Map Tiles API is not enabled for the existing key, the world remains usable with the public basemap and Rwanda GIS roads/boundaries. The UI reports the fallback rather than pretending photorealistic tiles loaded.

## Rwanda geographic coverage and limitations

Google's current coverage table lists Rwanda as having Map Tiles 2D/3D, geocoding, traffic and driving directions coverage, plus walking directions; Google 3D Maps JavaScript is not listed as available in Rwanda. Google's separate two-wheeler Routes API coverage list does include Rwanda. Bicycling directions are not listed for Rwanda.

Photorealistic 3D building/surface coverage is not the same as 3D terrain coverage and is not guaranteed in every town, village or rural area. The game streams real imagery where supplied, and falls back to actual map/road data where detailed 3D surface imagery is unavailable. The public Rwanda road layer is queried by viewport and may not contain every local street or footpath. No application can truthfully guarantee every unrecorded road, private road, new construction, building interior or village path.

## Performance

- CesiumJS is loaded on demand when the immersive world is opened.
- Google 3D tiles stream by camera visibility rather than downloading all of Rwanda.
- The world renderer caps resolution scale on mobile and observes container resizing, including orientation changes.
- The immersive explorer uses a collapsible mobile control panel, touch movement controls and safe-area-aware bottom controls.
- Rwanda roads are fetched by visible geographic extent; no country-wide bulk download is performed.
- Vehicle GLB assets are loaded only when a corresponding vehicle mode is selected.
- Test on physical Android devices; performance depends on GPU, memory, browser, thermal state, network and tile coverage.

## Run locally

Requirements: Node.js 20.19+ or 22.12+, Bun or npm, and a WebGL2-capable browser.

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

- Google Photorealistic 3D Tiles: https://developers.google.com/maps/documentation/tile/3d-tiles
- Google Map Tiles policies and attribution: https://developers.google.com/maps/documentation/tile/policies
- Google Routes two-wheeler coverage: https://developers.google.com/maps/documentation/routes/coverage-two-wheeled
- Google Maps country coverage: https://developers.google.com/maps/coverage
- Rwanda GeoData road network: https://geodata.rw/server/rest/services/basemap/Road_network/MapServer/0
- NISR open geospatial data: https://geospatial-open-data-site-nisrgis.hub.arcgis.com/
- Rwanda Space Agency geospatial portal: https://geospatial.space.gov.rw/
- CC0 vehicle assets: https://3dassets.dev/

Respect all Google Maps Platform, GeoData Rwanda, NISR, OpenStreetMap and asset-provider license, attribution, caching and redistribution requirements. Do not scrape or bulk-cache restricted map tiles.
