'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { MAP_LAYERS, type MapLayerId } from './mapLayers';
import { uiText } from '@/lib/i18n';

interface LayerTogglesProps {
  visible: MapLayerId[];
  counts: Partial<Record<MapLayerId, number>>;
  onToggle: (layer: MapLayerId) => void;
  locale?: string;
}

/**
 * `#rrggbb` to `rgb(r g b / alpha)`.
 *
 * The layer colours are hex because that is what Leaflet's path options want.
 * A chip needs the same hue at low alpha for its tint and ring, and deriving
 * it here keeps one colour per layer in `mapLayers.ts` — the alternative was
 * a second, hand-matched palette that would drift the first time one changed.
 */
function tint(hex: string, alpha: number): string {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgb(${r} ${g} ${b} / ${alpha})`;
}

/** A pixel of slack, so a scroller resting at its end is not read as mid-scroll. */
const EDGE_SLACK = 2;

/**
 * The map's only chrome: which layers are drawn, and how much of each there is.
 *
 * One row that scrolls sideways, never two that wrap. Ten layers wrapped onto
 * a second line ate a strip of the chart on every laptop, and the bar grew and
 * shrank as counts changed, nudging the map down mid-read.
 *
 * An active chip carries its layer's own colour — filled dot, tinted ring —
 * so the bar doubles as the map's legend and a glance at a green line on the
 * water finds "Fishing zones" without a separate key.
 */
export function LayerToggles({ visible, counts, onToggle, locale = 'en' }: LayerTogglesProps) {
  const t = uiText(locale);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // Which ends have more chips past them. A scrolling row with no edge to it
  // reads as the whole set, and the last layers simply go unseen.
  const [overflow, setOverflow] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) {
      return;
    }
    const maxScroll = el.scrollWidth - el.clientWidth;
    setOverflow({
      left: el.scrollLeft > EDGE_SLACK,
      right: maxScroll > EDGE_SLACK && el.scrollLeft < maxScroll - EDGE_SLACK,
    });
  }, []);

  // In an effect, never during render: the measurement needs a laid-out DOM,
  // and reading one while rendering is what makes Next.js hydration disagree.
  useEffect(() => {
    measure();
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, visible, locale]);

  return (
    <div className="relative">
      <div
        ref={scrollerRef}
        onScroll={measure}
        // A mouse has no sideways wheel, so a vertical scroll over the bar
        // moves it along; without this the last layers are reachable by
        // keyboard and touch only.
        onWheel={(event) => {
          const el = scrollerRef.current;
          if (!el || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
            return;
          }
          el.scrollLeft += event.deltaY;
        }}
        className="no-scrollbar flex gap-1.5 overflow-x-auto"
        role="group"
      >
        {MAP_LAYERS.map((layer) => {
          const active = visible.includes(layer.id);
          const count = counts[layer.id];
          const empty = count === 0;
          const on = active && !empty;
          const name = t(layer.textKey);

          return (
            <button
              key={layer.id}
              type="button"
              onClick={() => onToggle(layer.id)}
              disabled={empty}
              aria-pressed={on}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] whitespace-nowrap transition-colors duration-150 ${
                on
                  ? 'font-medium text-foam-100'
                  : 'border-abyss-800 bg-abyss-900/60 text-foam-300/55 hover:border-abyss-700 hover:text-foam-100'
              } ${empty ? 'cursor-not-allowed opacity-35 hover:border-abyss-800 hover:text-foam-300/55' : 'cursor-pointer'}`}
              style={
                on
                  ? {
                      borderColor: tint(layer.color, 0.45),
                      backgroundColor: tint(layer.color, 0.12),
                    }
                  : undefined
              }
              title={empty ? `No ${layer.label.toLowerCase()} to show` : `Toggle ${layer.label}`}
              aria-label={name}
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{
                  backgroundColor: on ? layer.color : 'transparent',
                  boxShadow: `inset 0 0 0 1.5px ${on ? layer.color : tint(layer.color, 0.55)}`,
                }}
                aria-hidden
              />
              {name}
              {count !== undefined ? (
                <span className={on ? 'text-foam-100/55' : 'text-foam-300/40'}>{count}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {overflow.left ? (
        <span
          className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-abyss-900 to-transparent"
          aria-hidden
        />
      ) : null}
      {overflow.right ? (
        <span
          className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-abyss-900 to-transparent"
          aria-hidden
        />
      ) : null}
    </div>
  );
}
