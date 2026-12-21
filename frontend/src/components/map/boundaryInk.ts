import type { BoundaryLook } from '@/lib/boundaryLook';

/**
 * How each kind of boundary is drawn. Apart from `mapInk.ts` because that file
 * loads Leaflet, which cannot run on the server: the Layers panel's key is
 * rendered there too, and importing Leaflet into it broke the production build.
 */

/** Told apart by dashes and hatching too, not by colour alone. */
export const BOUNDARY_INK = {
  treaty: '#9f1239',
  approximate: '#7c3aed',
  closed: '#be123c',
  caution: '#b45309',
  protected: '#0f766e',
} as const satisfies Record<BoundaryLook, string>;

/** Broken: not drawn from the text of an agreement, so it may not look as certain. */
export const BOUNDARY_DASH: Readonly<Partial<Record<BoundaryLook, string>>> = {
  approximate: '7 6',
  caution: '4 4',
  protected: '7 5',
};

/** Filled with a pattern as well as a colour, for sunlight and colour-blind eyes. */
export const BOUNDARY_PATTERN: Readonly<Partial<Record<BoundaryLook, string>>> = {
  closed: 'zone-fill--closed',
  caution: 'zone-fill--caution',
  protected: 'zone-fill--protected',
};
