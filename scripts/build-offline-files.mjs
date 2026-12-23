/**
 * Makes the two kinds of file the phone keeps for use without internet, from what is
 * already here. Run by hand after changing the icon: `node scripts/build-offline-files.mjs`.
 *
 *   frontend/public/icons/*.png        from src/app/icon.svg
 *   frontend/public/offline/coast.json the shape of the land, from Natural Earth 1:50m
 *                                      (public domain, via the `world-atlas` package)
 *
 * The coast is what the map shows when its pictures cannot be fetched. OpenStreetMap
 * forbids storing its tiles for offline use and EOX gives no permission for it, so no
 * tile is ever kept. At this scale the coast can be a kilometre or more off: it is a
 * picture to find your way about the screen with, not a chart.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'backend/package.json'));
const topojson = require('topojson-client');

const icons = join(root, 'frontend/public/icons');
const offline = join(root, 'frontend/public/offline');
mkdirSync(icons, { recursive: true });
mkdirSync(offline, { recursive: true });

const svg = readFileSync(join(root, 'frontend/src/app/icon.svg'), 'utf8');
const png = (source, size) => sharp(Buffer.from(source), { density: 600 }).resize(size, size).png();
for (const size of [192, 512]) await png(svg, size).toFile(join(icons, `icon-${size}.png`));
// Phones cut their own shape out of a "maskable" icon: no corners, and the sign kept inside.
const inner = svg.replace(/<svg[^>]*>|<\/svg>/g, '').replace(/<rect[^>]*\/>/, '');
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#061d30"/><g transform="translate(9.6 9.6) scale(0.7)">${inner}</g></svg>`;
await png(maskable, 512).toFile(join(icons, 'icon-maskable-512.png'));
await png(maskable, 180).toFile(join(icons, 'apple-touch-icon.png'));

/** The seas this app is about, with room around them. */
const [WEST, SOUTH, EAST, NORTH] = [60, -2, 102, 32];
const world = JSON.parse(readFileSync(require.resolve('world-atlas/land-50m.json'), 'utf8'));
const land = topojson.feature(world, world.objects.land);
const polygons = (land.features ?? [land]).flatMap(({ geometry }) =>
  geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates,
);

/** One side of the frame at a time (Sutherland–Hodgman). */
function clip(ring) {
  const sides = [
    [([x]) => x >= WEST, (a, b) => at(a, b, (WEST - a[0]) / (b[0] - a[0]))],
    [([x]) => x <= EAST, (a, b) => at(a, b, (EAST - a[0]) / (b[0] - a[0]))],
    [([, y]) => y >= SOUTH, (a, b) => at(a, b, (SOUTH - a[1]) / (b[1] - a[1]))],
    [([, y]) => y <= NORTH, (a, b) => at(a, b, (NORTH - a[1]) / (b[1] - a[1]))],
  ];
  return sides.reduce(
    (points, [inside, cross]) =>
      points.flatMap((point, index) => {
        const before = points.at(index - 1);
        const kept = inside(point) ? [point] : [];
        return inside(point) === inside(before) ? kept : [cross(before, point), ...kept];
      }),
    ring,
  );
}
const at = ([ax, ay], [bx, by], t) => [ax + (bx - ax) * t, ay + (by - ay) * t];
const short = (value) => Math.round(value * 1000) / 1000;

const shapes = polygons
  .map((rings) => rings.map(clip).filter((ring) => ring.length > 3))
  .filter((rings) => rings.length > 0)
  .map((rings) => rings.map((ring) => ring.map(([x, y]) => [short(x), short(y)])));
const file = join(offline, 'coast.json');
writeFileSync(
  file,
  JSON.stringify({
    source: 'Natural Earth 1:50m land, public domain (naturalearthdata.com)',
    frame: [WEST, SOUTH, EAST, NORTH],
    land: shapes,
  }),
);
console.log(`${shapes.length} pieces of land, ${Math.round(readFileSync(file).length / 1024)} KB`);
