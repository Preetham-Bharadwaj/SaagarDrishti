# Official maritime zone data

Drop `.geojson` files here and run `npm run db:seed:geo`. A zone with every
required property is loaded with `official = true`, replaces the derived
approximation of the same name, and stops being labelled approximate in the
API, on the map and in answers. **It also turns on warnings about crossing it**,
so a zone with anything missing is refused and the reason is logged.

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
        "authority": "Who publishes this line", // required
        "source": "Where the file came from", // required
        "version": "v12", // required
        "usage": "Licence or legal limits on using this dataset", // required
        // Required. Set it only when the responsible authority publishes this
        // as the legal line. A research dataset is not, however good it is.
        "legallyAuthoritative": true,
        "description": "Official EEZ boundary",
        "updated": "2026-01-31", // YYYY-MM-DD
        "restrictions": "What is not allowed inside, in the authority's words",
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

- **EEZ and the India–Sri Lanka line**: the responsible Indian authority (the
  Ministry of External Affairs, or the National Hydrographic Office). None
  publishes an open download that we could find.
- **Marine Regions (VLIZ)**, <https://marineregions.org>, holds good copies of
  the treaty lines under CC BY 4.0, but states that they are not for legal or
  navigational use. Do not mark them `legallyAuthoritative`.
- **Protected areas**: state forest or fisheries departments.
