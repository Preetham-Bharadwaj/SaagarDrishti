# Official maritime zone data

Drop `.geojson` files here and run `npm run db:seed:geo`. Anything found is
loaded with `official = true`, replaces the derived approximation of the same
name, and stops being labelled approximate in the API, on the map and in
answers.

Until you do, every boundary this project draws is a **derived approximation**
computed from the coastline — useful for "how far offshore am I", not a legal
boundary. See `docs/DATA_SOURCES.md`.

## Expected shape

```jsonc
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "name": "India EEZ", // required, unique
        "kind": "eez", // required, see list below
        "authority": "Ministry of External Affairs",
        "description": "Official EEZ boundary",
        // Optional, but shown to the user, so fill them in when you know them.
        "source": "Where the file came from",
        "version": "v12",
        "updated": "2026-01-31", // YYYY-MM-DD
        "restrictions": "What is not allowed inside, in the authority's words",
        "usage": "Licence or legal limits on using this dataset",
      },
      "geometry": { "type": "MultiPolygon", "coordinates": [] },
    },
  ],
}
```

Valid `kind` values: `eez`, `territorial_waters`, `contiguous_zone`,
`international_boundary`, `restricted_area`, `marine_protected_area`.

Coordinates must be WGS84 (EPSG:4326) in `[longitude, latitude]` order.

## Where to get it

- **EEZ / maritime boundaries** — Marine Regions (VLIZ), <https://marineregions.org>
- **Protected areas** — state forest or fisheries departments; Protected Planet
- **India–Sri Lanka IMBL** — the 1974/1976 agreement coordinates. This is the
  boundary that matters most for Tamil Nadu fishermen and is deliberately **not**
  shipped with a guess; load it from an authoritative source before relying on it.
