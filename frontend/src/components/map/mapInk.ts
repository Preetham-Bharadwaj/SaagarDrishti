import type { SafetyMapFeature } from '@saagardrishti/shared';
import L from 'leaflet';

/**
 * Colours and signs for everything drawn on the map.
 *
 * The sea is blue and the land is nearly white, so each ink is dark enough to
 * read on both, in daylight. No green: on a sea map it reads as "safe", and
 * nothing here can promise that.
 */
export const MAP_INK = {
  pfz: '#0b7f74',
  pfzSelected: '#005f56',
  pfzOld: '#64748b',
  route: '#1d4ed8',
  /** Routes compared but not chosen: grey, thinner, and underneath. */
  routeOther: '#64748b',
  casing: '#ffffff',
  cyclone: '#c2410c',
  position: '#1a73e8',
  /** A place read from the question, not measured. */
  positionAssumed: '#b45309',
  harbour: '#123e50',
  low: '#2563eb',
  moderate: '#b45309',
  rough: '#be123c',
  unknown: '#475569',
} as const;

/** Kept in `boundaryInk.ts`, which can load without Leaflet. */
export { BOUNDARY_INK } from './boundaryInk';

export const ALERT_INK: Readonly<Record<string, string>> = {
  extreme: '#9f1239',
  severe: '#d11a3f',
  moderate: '#b45309',
  minor: '#475569',
  unknown: '#475569',
};

/**
 * Community ink: violet, a hue no official layer uses, so a fisherman's
 * report can never be mistaken for an INCOIS zone or an IMD warning.
 */
export const COMMUNITY_INK = { report: '#a21caf', hazard: '#b45309', activity: '#7e22ce' } as const;

/** Minimal escape for text interpolated into a divIcon's raw HTML. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Leaflet rebuilds a marker whenever it is handed a new icon object, so the
// same picture is always the same object.
const icons = new Map<string, L.DivIcon>();

/**
 * A sign centred on its place. `html` must be escaped already. The picture is
 * hidden from screen readers, which then read the marker's own title.
 */
export function sign(html: string): L.DivIcon {
  const known = icons.get(html);
  if (known) return known;
  if (icons.size > 2_000) icons.clear();
  const icon = L.divIcon({
    className: 'map-sign',
    html: `<div aria-hidden="true">${html}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
  icons.set(html, icon);
  return icon;
}

const FISH =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M2 12c3-5 7.5-6.5 11-6.5 3 0 5 1.8 6 3.500L22.5 6.500v11L19 15c-1 1.7-3 3.5-6 3.500C9.5 18.5 5 17 2 12Z"/></svg>';
const ANCHOR =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="4.5" r="2.2"/><path d="M12 7v14M7.5 10.500h9M4 14c.6 4 4 7 8 7s7.4-3 8-7"/></svg>';

/** One fishing zone: its number, or a fish when nothing numbers it yet. */
export function zoneSign(zone: {
  rank: number | null;
  selected: boolean;
  recommended: boolean;
  avoid: boolean;
  dim: boolean;
}): L.DivIcon {
  const kind = zone.avoid ? ' zone-mark--avoid' : zone.recommended ? ' zone-mark--pick' : '';
  const badge = zone.avoid ? '⚠' : zone.recommended ? '★' : '';
  return sign(
    `<div class="zone-mark${kind}${zone.selected ? ' zone-mark--selected' : ''}${zone.dim ? ' zone-mark--dim' : ''}">` +
      `${zone.rank ?? FISH}${badge ? `<i>${badge}</i>` : ''}</div>`,
  );
}

/** Several zones too close together to draw apart at this zoom. */
export function zoneGroupSign(count: number, dim: boolean): L.DivIcon {
  return sign(
    `<div class="zone-group${dim ? ' zone-mark--dim' : ''}">${FISH}<b>${count}</b></div>`,
  );
}

export function harbourSign(chosen: boolean, small: boolean): L.DivIcon {
  return sign(
    small
      ? '<div class="harbour-dot"></div>'
      : `<div class="harbour-mark${chosen ? ' harbour-mark--chosen' : ''}">${ANCHOR}</div>`,
  );
}

/** The place a question was about: a pin, so it is neither the boat nor a harbour. */
export const askedSign = (): L.DivIcon =>
  sign(
    '<div class="asked-mark"><svg viewBox="0 0 24 32" width="26" height="34"><path d="M12 1C5.900 1 1 5.900 1 12c0 8 11 19 11 19s11-11 11-19C23 5.900 18.100 1 12 1Z" fill="#b45309" stroke="#ffffff" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="#ffffff"/></svg></div>',
  );

/** A name or a figure beside a mark. White edge, no box. */
export function wordSign(text: string, side: 'left' | 'right' | 'below', strong = false) {
  return sign(
    `<div class="map-word map-word--${side}${strong ? ' map-word--strong' : ''}">${escapeHtml(text)}</div>`,
  );
}

/** An official warning: a triangle, whatever its colour. */
export function alertSign(color: string, count: number): L.DivIcon {
  return sign(
    `<div class="alert-mark" style="color:${color}"><svg viewBox="0 0 28 26" width="30" height="28">` +
      '<path d="M14 2 26.5 24h-25Z" fill="currentColor" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>' +
      '<path d="M14 9.500v6.5" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/><circle cx="14" cy="20" r="1.7" fill="#fff"/></svg>' +
      `${count > 1 ? `<b>${count}</b>` : ''}</div>`,
  );
}

export function routeLabelSign(text: string, doubtful: boolean): L.DivIcon {
  return sign(
    `<div class="route-label${doubtful ? ' route-label--doubtful' : ''}">${escapeHtml(text)}</div>`,
  );
}

export function routeArrowSign(bearingDeg: number): L.DivIcon {
  return sign(
    `<div class="route-arrow" style="transform:translate(-50%,-50%) rotate(${Math.round(bearingDeg)}deg)">` +
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m3 10.5 5-5 5 5"/></svg></div>',
  );
}

export const destinationSign = (): L.DivIcon =>
  sign(
    '<div class="route-pin"><svg viewBox="0 0 28 36" width="30" height="38"><path d="M14 35C6 25 2 20 2 13a12 12 0 0 1 24 0c0 7-4 12-12 22Z" fill="#1d4ed8" stroke="#fff" stroke-width="2.5"/><circle cx="14" cy="13" r="4.5" fill="#fff"/></svg></div>',
  );

/** A sampled figure on the water: text on a soft round, or a ring for "not read". */
export function valueSign(text: string | null, color: string): L.DivIcon {
  return sign(
    text === null
      ? '<div class="sea-value sea-value--none">–</div>'
      : `<div class="sea-value" style="color:${color}">${escapeHtml(text)}</div>`,
  );
}

/** Points where water or air goes TO. The figure stays upright beneath. */
export function flowSign(toDeg: number, text: string, color: string): L.DivIcon {
  return sign(
    `<div class="flow-mark" style="color:${color}"><svg viewBox="0 0 24 24" width="20" height="20" style="transform:rotate(${Math.round(toDeg)}deg)">` +
      '<path d="M12 21V4M5.5 10.5 12 4l6.5 6.5" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M12 21V4M5.5 10.5 12 4l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      `<b>${escapeHtml(text)}</b></div>`,
  );
}

export function activitySign(count: number): L.DivIcon {
  return sign(`<div class="boats-mark">⛵ ${count}</div>`);
}

export function reportSign(emoji: string, hazard: boolean): L.DivIcon {
  return sign(`<div class="report-mark${hazard ? ' report-mark--hazard' : ''}">${emoji}</div>`);
}

/**
 * Each kind of danger the safety watch found has its own shape and sign, so it
 * can be told apart without colour: a circle is an official warning, a square a
 * forecast, a diamond the nearest point of a boundary.
 */
const SAFETY_SIGN: Readonly<
  Record<SafetyMapFeature['kind'], { sign: string; radius: string; turn: number }>
> = {
  official_area: { sign: '⚠', radius: '50%', turn: 0 },
  official_point: { sign: '⚠', radius: '50%', turn: 0 },
  cyclone: { sign: '🌀', radius: '50%', turn: 0 },
  forecast_point: { sign: '≈', radius: '4px', turn: 0 },
  boundary_point: { sign: '⛔', radius: '3px', turn: 45 },
};

export function safetySign(kind: SafetyMapFeature['kind'], color: string): L.DivIcon {
  const { sign: mark, radius, turn } = SAFETY_SIGN[kind];
  // A forecast is read where the boat is; its sign must not cover the boat.
  const lift = kind === 'forecast_point' ? '-160%' : '-50%';
  return sign(
    `<div style="transform:translate(-50%,${lift}) rotate(${turn}deg);width:28px;height:28px;display:flex;align-items:center;justify-content:center;` +
      `background:#fff;border:3px solid ${color};border-radius:${radius};box-shadow:0 1px 4px rgb(0 0 0/0.4)">` +
      `<span style="transform:rotate(${-turn}deg);font:700 15px/1 system-ui,sans-serif;color:${color}">${mark}</span></div>`,
  );
}
