import type { GeoPoint } from '@saagardrishti/shared';

import { haversineKm } from '../utils/geo';

/**
 * Path search over a bounded grid of sea cells. Pure: the caller says which
 * cells are closed and what crossing the others costs, so the search can be
 * tested without a database and can never decide by itself what is land.
 */

export interface Cell {
  row: number;
  col: number;
}

export interface Grid {
  minLon: number;
  minLat: number;
  lonStep: number;
  latStep: number;
  rows: number;
  cols: number;
  /** blocked[row][col] */
  blocked: boolean[][];
  /** Multiplies the length of a step there. Below 1 counts as 1, or A* stops being exact. */
  weight: number[][];
}

/** Keeps the search tractable: a 400 km trip at this cap is about 5 km per cell. */
export const MAX_GRID_SIDE = 100;
/** Room to go around a headland, in degrees. */
const PAD_DEG = 0.6;
/** Bounds are rounded out to this, so trips from nearly the same place share a mask. */
const SNAP_DEG = 0.1;
/** Backstop only; the grid itself bounds the search at MAX_GRID_SIDE². */
const SEARCH_DEADLINE_MS = 3_000;

export function makeGrid(a: GeoPoint, b: GeoPoint): Grid {
  const down = (value: number): number => Math.floor((value - PAD_DEG) / SNAP_DEG) * SNAP_DEG;
  const up = (value: number): number => Math.ceil((value + PAD_DEG) / SNAP_DEG) * SNAP_DEG;
  const minLon = down(Math.min(a.longitude, b.longitude));
  const minLat = down(Math.min(a.latitude, b.latitude));
  const spanLon = up(Math.max(a.longitude, b.longitude)) - minLon;
  const spanLat = up(Math.max(a.latitude, b.latitude)) - minLat;
  const step = Math.max(spanLon, spanLat) / (MAX_GRID_SIDE - 1);
  const cols = Math.min(MAX_GRID_SIDE, Math.ceil(spanLon / step) + 1);
  const rows = Math.min(MAX_GRID_SIDE, Math.ceil(spanLat / step) + 1);
  return {
    minLon,
    minLat,
    lonStep: spanLon / (cols - 1),
    latStep: spanLat / (rows - 1),
    rows,
    cols,
    blocked: Array.from({ length: rows }, () => Array.from({ length: cols }, () => false)),
    weight: Array.from({ length: rows }, () => Array.from({ length: cols }, () => 1)),
  };
}

export const cellPoint = (grid: Grid, cell: Cell): GeoPoint => ({
  longitude: grid.minLon + cell.col * grid.lonStep,
  latitude: grid.minLat + cell.row * grid.latStep,
});

const isBlocked = (grid: Grid, row: number, col: number): boolean =>
  grid.blocked[row]?.[col] ?? true;

const weightAt = (grid: Grid, row: number, col: number): number =>
  Math.max(1, grid.weight[Math.round(row)]?.[Math.round(col)] ?? 1);

/** The nearest open cells to a point that may itself be closed, e.g. a harbour. */
export function nearestOpenCells(
  grid: Grid,
  point: GeoPoint,
  count: number,
  withinKm: number,
): Cell[] {
  const row = Math.round((point.latitude - grid.minLat) / grid.latStep);
  const col = Math.round((point.longitude - grid.minLon) / grid.lonStep);
  const reach = Math.ceil(withinKm / (110 * Math.min(grid.latStep, grid.lonStep))) + 1;
  const found: Array<{ cell: Cell; km: number }> = [];
  for (let r = row - reach; r <= row + reach; r += 1) {
    for (let c = col - reach; c <= col + reach; c += 1) {
      if (isBlocked(grid, r, c)) continue;
      const cell = { row: r, col: c };
      const km = haversineKm(point, cellPoint(grid, cell));
      if (km <= withinKm) found.push({ cell, km });
    }
  }
  return found
    .sort((a, b) => a.km - b.km)
    .slice(0, count)
    .map(({ cell }) => cell);
}

/** Minimal binary heap; the grid is small enough that this beats a library. */
class MinHeap {
  private readonly items: Array<{ key: number; value: number }> = [];

  push(key: number, value: number): void {
    const { items } = this;
    let index = items.length;
    items.push({ key, value });
    while (index > 0) {
      const parent = (index - 1) >> 1;
      const above = items[parent];
      if (!above || above.key <= key) break;
      items[index] = above;
      index = parent;
    }
    items[index] = { key, value };
  }

  pop(): number | undefined {
    const { items } = this;
    const top = items[0];
    const last = items.pop();
    if (!top || !last) return undefined;
    if (items.length > 0) {
      let index = 0;
      for (;;) {
        let child = 2 * index + 1;
        const left = items[child];
        if (!left) break;
        const right = items[child + 1];
        if (right && right.key < left.key) child += 1;
        const smaller = items[child];
        if (!smaller || smaller.key >= last.key) break;
        items[index] = smaller;
        index = child;
      }
      items[index] = last;
    }
    return top.value;
  }
}

/** A way between an end of the trip and the grid, and what using it costs. */
export interface Link {
  cell: Cell;
  costKm: number;
}

export interface SearchInput {
  grid: Grid;
  starts: readonly Link[];
  goals: readonly Link[];
  /** Where the trip ends. Goal links may not cost less than the distance to it. */
  target: GeoPoint;
  deadlineMs?: number;
}

const NEIGHBOURS = [-1, 0, 1].flatMap((dr) =>
  [-1, 0, 1].filter((dc) => dr !== 0 || dc !== 0).map((dc) => [dr, dc] as const),
);

/** A*: the cheapest way through open cells, or null when there is none. */
export function findPath(input: SearchInput): Cell[] | null {
  const { grid, target } = input;
  const key = (cell: Cell): number => cell.row * grid.cols + cell.col;
  const cellOf = (at: number): Cell => ({ row: Math.floor(at / grid.cols), col: at % grid.cols });
  const stopAt = Date.now() + (input.deadlineMs ?? SEARCH_DEADLINE_MS);

  const goals = new Map<number, number>();
  for (const { cell, costKm } of input.goals) {
    goals.set(key(cell), Math.min(costKm, goals.get(key(cell)) ?? Infinity));
  }
  /** Stands for the destination itself, reached from any goal cell. */
  const END = -1;
  const cost = new Map<number, number>();
  const from = new Map<number, number>();
  const closed = new Set<number>();
  const open = new MinHeap();
  for (const { cell, costKm } of input.starts) {
    if (isBlocked(grid, cell.row, cell.col)) continue;
    const at = key(cell);
    if (costKm < (cost.get(at) ?? Infinity)) {
      cost.set(at, costKm);
      open.push(costKm + haversineKm(cellPoint(grid, cell), target), at);
    }
  }

  for (let expanded = 0; ; expanded += 1) {
    const current = open.pop();
    if (current === undefined) return null;
    if (current === END) {
      const path: Cell[] = [];
      for (let at = from.get(END); at !== undefined; at = from.get(at)) path.push(cellOf(at));
      return path.reverse();
    }
    if (closed.has(current)) continue;
    closed.add(current);
    if (expanded % 512 === 0 && Date.now() > stopAt) return null;

    const base = cost.get(current) ?? Infinity;
    const goalCost = goals.get(current);
    if (goalCost !== undefined && base + goalCost < (cost.get(END) ?? Infinity)) {
      cost.set(END, base + goalCost);
      from.set(END, current);
      open.push(base + goalCost, END);
    }
    const cell = cellOf(current);
    const here = cellPoint(grid, cell);
    for (const [dr, dc] of NEIGHBOURS) {
      const row = cell.row + dr;
      const col = cell.col + dc;
      if (isBlocked(grid, row, col)) continue;
      const at = key({ row, col });
      if (closed.has(at)) continue;
      const there = cellPoint(grid, { row, col });
      const factor = (weightAt(grid, cell.row, cell.col) + weightAt(grid, row, col)) / 2;
      const total = base + haversineKm(here, there) * factor;
      if (total < (cost.get(at) ?? Infinity)) {
        cost.set(at, total);
        from.set(at, current);
        open.push(total + haversineKm(there, target), at);
      }
    }
  }
}

/**
 * Removes the grid's staircase without undoing what the search decided: a
 * shortcut is taken only where every cell under it is open and, counting the
 * same weights, it costs no more than the path it replaces. The result is
 * still only as good as the grid, so the caller checks it against the real
 * coastline before anyone sees it.
 */
export function straighten(grid: Grid, cells: readonly Cell[]): Cell[] {
  if (cells.length <= 2) return [...cells];
  const costOfLine = (a: Cell, b: Cell): number => {
    // Four looks per cell crossed. What slips between them is caught by the caller.
    const steps = Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col)) * 4;
    const length = haversineKm(cellPoint(grid, a), cellPoint(grid, b));
    let total = 0;
    for (let i = 0; i < steps; i += 1) {
      const t = (i + 0.5) / steps;
      const row = a.row + (b.row - a.row) * t;
      const col = a.col + (b.col - a.col) * t;
      if (isBlocked(grid, Math.round(row), Math.round(col))) return Infinity;
      total += (length / steps) * weightAt(grid, row, col);
    }
    return total;
  };

  const result: Cell[] = [cells[0] as Cell];
  let anchor = 0;
  while (anchor < cells.length - 1) {
    let next = anchor + 1;
    let along = 0;
    for (let i = anchor + 1; i < cells.length; i += 1) {
      const a = cells[i - 1] as Cell;
      const b = cells[i] as Cell;
      const factor = (weightAt(grid, a.row, a.col) + weightAt(grid, b.row, b.col)) / 2;
      along += haversineKm(cellPoint(grid, a), cellPoint(grid, b)) * factor;
      if (i > anchor + 1 && costOfLine(cells[anchor] as Cell, cells[i] as Cell) <= along * 1.002) {
        next = i;
      }
    }
    result.push(cells[next] as Cell);
    anchor = next;
  }
  return result;
}

/** Closes the cells around a line, so a search that failed a check looks elsewhere. */
export function blockNear(grid: Grid, a: GeoPoint, b: GeoPoint): void {
  const steps = Math.max(2, Math.ceil(haversineKm(a, b) / 2));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const row = Math.round(
      (a.latitude + (b.latitude - a.latitude) * t - grid.minLat) / grid.latStep,
    );
    const col = Math.round(
      (a.longitude + (b.longitude - a.longitude) * t - grid.minLon) / grid.lonStep,
    );
    const line = grid.blocked[row];
    if (line && col >= 0 && col < grid.cols) line[col] = true;
  }
}
