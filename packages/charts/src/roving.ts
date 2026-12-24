import { tracked } from '@glimmer/tracking'

/**
 * The mark after a key press in a roving tab stop of `count` marks, or null for a key that
 * does not move. ArrowRight and ArrowDown go to the next mark, ArrowLeft and ArrowUp to the
 * previous one, Home and End to the ends. The arrows go round.
 */
export function nextIndex(current: number, key: string, count: number): number | null {
  if (count <= 0) return null
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (current + 1) % count
    case 'ArrowLeft':
    case 'ArrowUp':
      return (current - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}

/** The attribute of the marks of a roving tab stop. */
const MARK = '[data-roving]'

/**
 * One tab stop for all the marks of a chart. The mark `active` has `tabindex="0"`, the others
 * `-1`. The chart puts `onKeydown` and `onFocusin` on its SVG: one listener of each, for all
 * the marks.
 */
export class RovingFocus {
  @tracked active = 0

  readonly #count: () => number

  /** `count` gives the number of marks of the chart now. */
  constructor(count: () => number) {
    this.#count = count
  }

  /** The `tabindex` of the mark `index`. The last mark is the tab stop when `active` is gone. */
  tabIndex = (index: number): string =>
    index === Math.min(this.active, this.#count() - 1) ? '0' : '-1'

  onKeydown = (event: KeyboardEvent): void => {
    const root = event.currentTarget
    if (!(root instanceof Element) || event.altKey || event.ctrlKey || event.metaKey) return
    const marks = Array.from(root.querySelectorAll<SVGElement | HTMLElement>(MARK))
    const at = marks.indexOf(event.target as SVGElement | HTMLElement)
    const next = nextIndex(at >= 0 ? at : this.active, event.key, marks.length)
    if (next === null) return
    event.preventDefault()
    this.active = next
    marks[next]?.focus()
  }

  onFocusin = (event: FocusEvent): void => {
    const root = event.currentTarget
    if (!(root instanceof Element) || !(event.target instanceof Element)) return
    const at = Array.from(root.querySelectorAll(MARK)).indexOf(event.target)
    if (at >= 0 && at !== this.active) this.active = at
  }
}
