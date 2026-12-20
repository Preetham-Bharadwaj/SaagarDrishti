'use client';

import type { GeoPoint, Position } from '@saagardrishti/shared';
import L from 'leaflet';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { useMap } from 'react-leaflet';

/** The whole coast, when there is nothing nearer to show. */
const INDIA = L.latLngBounds([5.5, 67], [25, 94.5]);

interface Edges {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * How much of each side of the map is under a card or a panel, as it is drawn
 * now. A wide one takes the top or the bottom, a narrow one a side.
 */
export function coveredEdges(box: HTMLElement): Edges {
  const edges: Edges = { top: 0, right: 0, bottom: 0, left: 0 };
  const map = box.getBoundingClientRect();
  const frame = box.closest('.map-frame') ?? box;
  for (const cover of frame.querySelectorAll('[data-map-cover]')) {
    const card = cover.getBoundingClientRect();
    if (card.width === 0 || card.height === 0) continue;
    if (card.width > map.width * 0.6) {
      const below = map.bottom - card.bottom < card.top - map.top;
      if (below) edges.bottom = Math.max(edges.bottom, map.bottom - card.top);
      else edges.top = Math.max(edges.top, card.bottom - map.top);
    } else if (card.left - map.left < map.right - card.right) {
      edges.left = Math.max(edges.left, card.right - map.left);
    } else edges.right = Math.max(edges.right, map.right - card.left);
  }
  return edges;
}

interface ViewDirectorProps {
  results: Position[];
  /** The place to show when there are no results. */
  focus: GeoPoint | null;
  /**
   * Changes when somebody asked for something new: an answer, a zone, a
   * route. The map then goes there, wherever it was.
   */
  asked: string;
  /** The card or panel lying over the map. Its real size is measured. */
  cover: 'card' | 'plan' | null;
  fitRef: RefObject<(() => void) | null>;
}

/**
 * Moves the map to what was asked, once, and otherwise leaves it alone.
 *
 * After a hand has moved the map, only a new answer or choice moves it again:
 * a boat under way gets a new position every minute, and following each one
 * would snatch the map from whoever is reading it.
 */
export function ViewDirector({ results, focus, asked, cover, fitRef }: ViewDirectorProps) {
  const map = useMap();
  const moved = useRef(false);
  const shown = useRef<string | null>(null);
  // Leaflet drops a new view asked for while a zoom is still running. The plan
  // opens right after its route is drawn, so that is when it matters.
  const zooming = useRef(false);
  const again = useRef(false);

  useEffect(() => {
    const byHand = () => {
      moved.current = true;
    };
    const box = map.getContainer();
    const pinch = (event: TouchEvent) => {
      if (event.touches.length > 1) byHand();
    };
    const started = () => {
      zooming.current = true;
    };
    const ended = () => {
      zooming.current = false;
      if (!again.current) return;
      again.current = false;
      if (!moved.current) latest.current();
    };
    map.on('zoomanim', started);
    map.on('moveend', ended);
    map.on('dragstart dblclick byhand', byHand);
    box.addEventListener('wheel', byHand, { passive: true });
    box.addEventListener('touchstart', pinch, { passive: true });
    return () => {
      map.off('zoomanim', started);
      map.off('moveend', ended);
      map.off('dragstart dblclick byhand', byHand);
      box.removeEventListener('wheel', byHand);
      box.removeEventListener('touchstart', pinch);
    };
  }, [map]);

  const fit = useCallback(() => {
    const size = map.getSize();
    // Leaflet's fly animation divides by the container size: on a hidden map
    // every frame becomes LatLng(NaN, NaN) and throws. Jump there instead.
    const visible = size.x > 0 && size.y > 0;
    if (zooming.current && visible) {
      again.current = true;
      return;
    }
    if (results.length > 0 && visible) {
      const bounds = L.latLngBounds(results.map(([lon, lat]) => [lat, lon]));
      const wide = size.x >= 700;
      // Never so much padding that a small map has no room left.
      const room = (wanted: number, side: number): number => Math.min(wanted, side * 0.35);
      const under = coveredEdges(map.getContainer());
      // Enough left over on each axis for the trip itself to be seen.
      const least = (covered: number, plain: number, side: number): number =>
        covered > 0 ? Math.min(covered + 24, side * 0.62) : room(plain, side);
      map.fitBounds(bounds, {
        paddingTopLeft: [least(under.left, 36, size.x), least(under.top, wide ? 64 : 40, size.y)],
        paddingBottomRight: [least(under.right, 70, size.x), least(under.bottom, 48, size.y)],
        maxZoom: 11,
      });
      return;
    }
    const point: [number, number] | null =
      focus && Number.isFinite(focus.latitude) && Number.isFinite(focus.longitude)
        ? [focus.latitude, focus.longitude]
        : null;
    if (point && visible) map.flyTo(point, 9, { duration: 0.9 });
    else if (point) map.setView(point, 9, { animate: false });
    else if (visible) map.fitBounds(INDIA);
  }, [map, results, focus]);

  const latest = useRef(fit);
  useEffect(() => {
    latest.current = fit;
    fitRef.current = fit;
  }, [fit, fitRef]);

  // Leaflet measures its container once. When the panel is shown, resized or
  // laid out after mount, re-measure, or tiles stay grey and maths uses 0×0.
  // On a phone an answer arrives while its sheet covers the map: what was
  // fitted into that strip is fitted again once there is room to see it.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    let later: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
      clearTimeout(later);
      later = setTimeout(() => {
        if (shown.current !== null && !moved.current) latest.current();
      }, 250);
    });
    observer.observe(map.getContainer());
    return () => {
      clearTimeout(later);
      observer.disconnect();
    };
  }, [map]);

  // A kilometre or so is not a new place.
  const place = focus ? `${focus.latitude.toFixed(1)}:${focus.longitude.toFixed(1)}` : '';
  const found = `${results.length}:${results[0]?.join() ?? ''}`;
  // With neither card nor plan open (the layers list, say) the map stays as it
  // was fitted: measuring then left the zone under its own card afterwards.
  const laid = useRef(cover);
  useEffect(() => {
    if (cover) laid.current = cover;
    const now = `${asked}|${place}|${found}|${laid.current ?? ''}`;
    const before = shown.current;
    if (before === now) return;
    const sameQuestion = before?.split('|')[0] === asked;
    shown.current = now;
    if (before === null && results.length === 0 && !focus) return;
    if (!sameQuestion) moved.current = false;
    if (!moved.current) fit();
  }, [asked, place, found, cover, fit, focus, results.length]);

  return null;
}
