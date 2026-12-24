// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { RovingFocus } from '../src/roving.ts'

/** A chart of `count` marks with the listener of a RovingFocus, in the document. */
function chart(count: number) {
  const roving = new RovingFocus(() => count)
  const root = document.createElement('div')
  for (let i = 0; i < count; i++) {
    const mark = document.createElement('button')
    mark.dataset['roving'] = ''
    root.append(mark)
  }
  root.addEventListener('keydown', roving.onKeydown)
  document.body.append(root)
  const press = (index: number, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    root.children[index]!.dispatchEvent(event)
    return event.defaultPrevented
  }
  return { roving, press }
}

afterEach(() => document.body.replaceChildren())

describe('RovingFocus: the keys', () => {
  it('moves the tab stop with an arrow key', () => {
    const { roving, press } = chart(3)
    expect(press(0, 'ArrowRight')).toBe(true)
    expect(roving.active).toBe(1)
    expect(document.activeElement).toBe(document.querySelectorAll('button')[1])
  })

  it('leaves the shortcuts of the browser alone, such as Alt+ArrowLeft to go back', () => {
    const { roving, press } = chart(3)
    for (const init of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      expect(press(1, 'ArrowLeft', init)).toBe(false)
      expect(press(1, 'End', init)).toBe(false)
    }
    expect(roving.active).toBe(0)
  })
})
