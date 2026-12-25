interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
  /** The number of points with finite coordinates. */
  finite: number
}

const isFinitePoint = (x: number, y: number) => Number.isFinite(x) && Number.isFinite(y)

/** The x and the y values of the points `x, y, x, y, …`. A last value with no y is not a point. */
function split(points: ArrayLike<number>): { xs: Float64Array; ys: Float64Array } {
  const count = Math.floor(points.length / 2)
  const xs = new Float64Array(count)
  const ys = new Float64Array(count)
  for (let i = 0; i < count; i++) {
    xs[i] = points[i * 2]!
    ys[i] = points[i * 2 + 1]!
  }
  return { xs, ys }
}

/** The bounds of the finite points. With none: from 0 to 1. */
function boundsOf(xs: Float64Array, ys: Float64Array): Bounds {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let finite = 0
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i]!
    const y = ys[i]!
    if (!isFinitePoint(x, y)) continue
    finite++
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  return finite === 0
    ? { minX: 0, minY: 0, maxX: 1, maxY: 1, finite }
    : { minX, minY, maxX, maxY, finite }
}

/** The columns or the rows of the grid: `count` cells of `size` from `min`. */
interface Axis {
  readonly min: number
  readonly size: number
  readonly count: number
}

/** The cell of a coordinate on an axis. A coordinate out of the grid is in the first or last cell. */
function cellAt(axis: Axis, at: number): number {
  const cell = Math.floor((at - axis.min) / axis.size)
  return cell < 0 ? 0 : cell >= axis.count ? axis.count - 1 : cell
}

/** The least distance from `at` to a cell before `first` or after `last`, or Infinity with none. */
function gapOf(axis: Axis, at: number, first: number, last: number): number {
  const before = first > 0 ? at - (axis.min + first * axis.size) : Infinity
  const after = last < axis.count - 1 ? axis.min + (last + 1) * axis.size - at : Infinity
  return Math.min(before, after)
}

/** The nearest point so far of one query. */
interface Search {
  readonly x: number
  readonly y: number
  best: number
  bestSq: number
}

/**
 * A spatial index of points for a nearest-point lookup: a uniform grid of about 2 points for
 * each cell. A counting sort builds it in O(n), and a query looks at the cells in rings around
 * the cell of the query point until no closer point can be in the next ring.
 *
 * The index keeps the coordinates that it gets. Give the coordinates in the units of the
 * distance: for a chart, the pixels of the plot at zoom 1.
 */
export class PointIndex {
  /** The number of points in the index: the points with finite coordinates. */
  readonly size: number
  readonly #xs: Float64Array
  readonly #ys: Float64Array
  readonly #cols: Axis
  readonly #rows: Axis
  /** The first item of each cell in `#items`; cell `c` has `#items[#starts[c] .. #starts[c+1]]`. */
  readonly #starts: Uint32Array
  /** The point indexes, sorted by cell. */
  readonly #items: Uint32Array

  /** An index of the points `x, y, x, y, …`. The result of `nearest` is the point number. */
  constructor(points: ArrayLike<number>) {
    const { xs, ys } = split(points)
    this.#xs = xs
    this.#ys = ys
    const { minX, minY, maxX, maxY, finite } = boundsOf(xs, ys)
    this.size = finite
    const width = Math.max(maxX - minX, 1e-9)
    const height = Math.max(maxY - minY, 1e-9)
    const cells = Math.max(1, Math.ceil(finite / 2))
    const cols = Math.min(cells, Math.max(1, Math.round(Math.sqrt(cells * (width / height)))))
    const rows = Math.max(1, Math.min(cells, Math.ceil(cells / cols)))
    // A little more than the bounds, so the point at the maximum falls in the last cell.
    this.#cols = { min: minX, size: (width / cols) * (1 + 1e-9), count: cols }
    this.#rows = { min: minY, size: (height / rows) * (1 + 1e-9), count: rows }
    this.#starts = new Uint32Array(cols * rows + 1)
    this.#items = new Uint32Array(finite)
    this.#sort()
  }

  /** A counting sort of the finite points by cell, into `#starts` and `#items`. */
  #sort(): void {
    const xs = this.#xs
    const ys = this.#ys
    const starts = this.#starts
    const cells = starts.length - 1
    const cellOf = new Int32Array(xs.length)
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i]!
      const y = ys[i]!
      const cell = isFinitePoint(x, y)
        ? this.#cell(cellAt(this.#cols, x), cellAt(this.#rows, y))
        : -1
      cellOf[i] = cell
      if (cell >= 0) starts[cell + 1]!++
    }
    for (let c = 0; c < cells; c++) starts[c + 1]! += starts[c]!
    const fill = starts.slice(0, cells)
    for (let i = 0; i < xs.length; i++) {
      const cell = cellOf[i]!
      if (cell >= 0) this.#items[fill[cell]!++] = i
    }
  }

  /** An index of the points with the coordinates `x[i], y[i]`. */
  static fromXY(x: ArrayLike<number>, y: ArrayLike<number>): PointIndex {
    const count = Math.min(x.length, y.length)
    const points = new Float64Array(count * 2)
    for (let i = 0; i < count; i++) {
      points[i * 2] = x[i]!
      points[i * 2 + 1] = y[i]!
    }
    return new PointIndex(points)
  }

  /**
   * The number of the point nearest to `(x, y)`, or -1 when the index is empty or no point is
   * within `maxDistance`.
   */
  nearest(x: number, y: number, maxDistance = Infinity): number {
    if (this.size === 0) return -1
    const cx = cellAt(this.#cols, x)
    const cy = cellAt(this.#rows, y)
    const bestSq = maxDistance === Infinity ? Infinity : maxDistance * maxDistance
    const search: Search = { x, y, best: -1, bestSq }
    this.#visit(search, cx, cy)
    for (let ring = 0; this.#canBeCloser(search, cx, cy, ring); ring++) {
      this.#visitRing(search, cx, cy, ring + 1)
    }
    return search.best
  }

  /** Looks at the points of one cell. */
  #visit(search: Search, col: number, row: number): void {
    const cell = this.#cell(col, row)
    const end = this.#starts[cell + 1]!
    for (let k = this.#starts[cell]!; k < end; k++) {
      const i = this.#items[k]!
      const dx = this.#xs[i]! - search.x
      const dy = this.#ys[i]! - search.y
      const sq = dx * dx + dy * dy
      if (sq < search.bestSq || (sq === search.bestSq && search.best === -1)) {
        search.bestSq = sq
        search.best = i
      }
    }
  }

  /** Looks at the cells at `ring` cells from the cell `cx`, `cy` (1 or more). */
  #visitRing(search: Search, cx: number, cy: number, ring: number): void {
    const lastCol = this.#cols.count - 1
    const lastRow = this.#rows.count - 1
    for (let col = Math.max(cx - ring, 0); col <= Math.min(cx + ring, lastCol); col++) {
      if (cy - ring >= 0) this.#visit(search, col, cy - ring)
      if (cy + ring <= lastRow) this.#visit(search, col, cy + ring)
    }
    for (let row = Math.max(cy - ring + 1, 0); row <= Math.min(cy + ring - 1, lastRow); row++) {
      if (cx - ring >= 0) this.#visit(search, cx - ring, row)
      if (cx + ring <= lastCol) this.#visit(search, cx + ring, row)
    }
  }

  /** True when a cell out of the rings `0` to `ring` can have a closer point. */
  #canBeCloser(search: Search, cx: number, cy: number, ring: number): boolean {
    const bound = Math.min(
      gapOf(this.#cols, search.x, cx - ring, cx + ring),
      gapOf(this.#rows, search.y, cy - ring, cy + ring),
    )
    return bound !== Infinity && !(bound > 0 && bound * bound >= search.bestSq)
  }

  /** The number of the cell at `col`, `row`. */
  #cell(col: number, row: number): number {
    return row * this.#cols.count + col
  }
}
