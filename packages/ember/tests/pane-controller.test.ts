// @vitest-environment jsdom
// The pane controller with no Ember: each gesture and each branch of it. The render tests of
// test-app check the same gestures in a browser.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdgeBase } from '@spline-ts/core'
import { LONG_PRESS_MS } from '../src/pane-controller.ts'
import { installBrowser, makePane, placed, type PaneOptions } from './pane-fixture.ts'

let made: ReturnType<typeof makePane>[] = []
const pane = (options: PaneOptions) => {
  const result = makePane(options)
  made.push(result)
  return result
}

beforeEach(installBrowser)
afterEach(() => {
  for (const each of made) each.remove()
  made = []
  vi.useRealTimers()
})

const ab = () => [placed('a', 0, 0), placed('b', 300, 100)]
const EDGE: EdgeBase = { id: 'e', source: 'a', target: 'b' }
const SHIFT = { shiftKey: true }
const TOUCH = { pointerType: 'touch' }

describe('the listeners of the pane', () => {
  it('follows the pointer in flow units, but not during a gesture', () => {
    const p = pane({ nodes: ab(), scale: 2 })
    p.state.setViewport({ x: 50, y: 0, zoom: 2 })
    p.pointer('pointermove', p.pane, 210, 120)
    // ((210 - 10) / 2 - 50) / 2 and ((120 - 20) / 2 - 0) / 2
    expect(p.state.pointer).toEqual({ x: 25, y: 25 })
    p.down(p.node('a'), 20, 30)
    p.pointer('pointermove', p.pane, 610, 20)
    expect(p.state.pointer).toEqual({ x: 25, y: 25 })
  })

  it('sets the hovered and the focused node', () => {
    const p = pane({ nodes: ab() })
    p.pointer('pointerover', p.node('a', '.action'), 0, 0)
    expect(p.state.hovered).toBe('a')
    p.pointer('pointerout', p.node('a'), 0, 0, { relatedTarget: p.node('b') })
    expect(p.state.hovered).toBe('b')
    p.pointer('pointerout', p.node('b'), 0, 0)
    expect(p.state.hovered).toBeNull()
    p.pointer('pointerover', p.pane, 0, 0)
    expect(p.state.hovered).toBeNull()
    p.node('b').focus()
    expect([p.state.focused, p.state.activeId]).toEqual(['b', 'b'])
    p.pane.focus()
    expect([p.state.focused, p.state.activeId]).toEqual([null, 'b'])
    p.node('a').focus()
    p.node('a').blur()
    expect([p.state.focused, p.state.activeId]).toEqual([null, 'a'])
  })

  it('gives a click on an action to the host, with its node', () => {
    const p = pane({ nodes: ab() })
    p.node('b', '.action').click()
    p.node('b').click()
    const outside = document.createElement('div')
    outside.setAttribute('data-spline-action', 'run')
    outside.append(p.pane)
    document.body.append(outside)
    p.pane.click()
    outside.remove()
    expect(p.take()).toEqual(['action "run" "b"'])
  })

  it('gives a key to the host out of a gesture only', () => {
    const p = pane({ nodes: ab() })
    p.key('x', p.pane)
    p.down(p.node('a'), 20, 30)
    p.key('y', p.pane)
    p.up(20, 30)
    p.key('z', p.pane)
    expect(p.take().filter(line => line.startsWith('key'))).toEqual(['key "x"', 'key "z"'])
  })

  it('removes each listener on destroy', () => {
    const p = pane({ nodes: ab() })
    p.down(p.node('a'), 20, 30)
    p.controller.destroy()
    p.move(100, 100)
    p.frame()
    p.up(100, 100)
    p.key('x', p.pane)
    p.pointer('pointerover', p.node('a'), 0, 0)
    expect(p.take()).toEqual([])
    expect(p.state.hovered).toBeNull()
  })
})

describe('a click', () => {
  it('selects a node, an edge or nothing', () => {
    const [a, b] = ab()
    const p = pane({ nodes: [a!, { ...b!, selected: true }], edges: [EDGE] })
    p.down(p.node('a'), 20, 30)
    expect(document.activeElement).toBe(p.node('a'))
    // A move of less than one pixel is a click.
    p.move(20.5, 30)
    p.up(20.5, 30)
    expect(p.take()).toEqual([
      'nodes [{"id":"a","type":"select","selected":true},{"id":"b","type":"select","selected":false}]',
    ])
    p.down(p.find('.spline-edge'), 200, 60)
    expect(document.activeElement).toBe(p.node('a'))
    p.up(200, 60)
    expect(p.take()).toEqual([
      'nodes [{"id":"b","type":"select","selected":false}]',
      'edges [{"id":"e","type":"select","selected":true}]',
    ])
    const down = p.down(p.pane, 500, 300)
    expect(down.defaultPrevented).toBe(false)
    p.up(500, 300)
    expect(document.activeElement).toBe(p.pane)
    expect(p.take()).toEqual(['nodes [{"id":"b","type":"select","selected":false}]'])
  })

  it('adds with Shift, and keeps the other selection', () => {
    const [a, b] = ab()
    const p = pane({
      nodes: [a!, { ...b!, selected: true }],
      edges: [
        { ...EDGE, selected: true },
        { ...EDGE, id: 'f' },
      ],
    })
    p.down(p.node('a'), 20, 30, SHIFT)
    p.up(20, 30)
    expect(p.take()).toEqual(['nodes [{"id":"a","type":"select","selected":true}]'])
    p.down(p.node('b'), 320, 130, SHIFT)
    p.up(320, 130)
    expect(p.take()).toEqual(['nodes [{"id":"b","type":"select","selected":false}]'])
    p.down(p.find('[data-id="f"]'), 200, 60, SHIFT)
    p.up(200, 60)
    expect(p.take()).toEqual(['edges [{"id":"f","type":"select","selected":true}]'])
  })

  it('selects nothing when the elements are not selectable, but moves the focus', () => {
    const p = pane({ nodes: ab(), edges: [EDGE], host: { elementsSelectable: false } })
    p.down(p.node('a'), 20, 30)
    p.up(20, 30)
    p.down(p.pane, 500, 300, SHIFT)
    p.up(500, 300)
    expect(document.activeElement).toBe(p.pane)
    p.down(p.pane, 500, 300, TOUCH)
    p.up(500, 300)
    expect(p.take()).toEqual([])
  })

  it('leaves the controls of a node and the other buttons of the mouse alone', () => {
    const p = pane({ nodes: ab() })
    for (const part of ['.nodrag', '.action']) {
      expect(p.down(p.node('a', part), 20, 30).defaultPrevented).toBe(false)
      p.up(20, 30)
    }
    p.down(p.node('a'), 20, 30, { button: 2 })
    p.up(20, 30)
    const panel = document.createElement('div')
    document.body.append(panel)
    p.pointer('pointerdown', panel, 0, 0)
    expect(p.take()).toEqual([])
    // A pen and a finger have no button to check.
    p.down(p.node('a'), 20, 30, { button: 2, pointerType: 'pen' })
    p.up(20, 30)
    expect(p.take()).toHaveLength(1)
  })

  it('ignores the other pointers', () => {
    const p = pane({ nodes: ab() })
    p.down(p.node('a'), 20, 30)
    p.down(p.node('b'), 320, 130, { pointerId: 2 })
    p.move(200, 200, { pointerId: 2 })
    p.up(200, 200, { pointerId: 2 })
    p.frame()
    expect(p.take()).toEqual([])
    p.up(20, 30)
    expect(p.take()).toEqual(['nodes [{"id":"a","type":"select","selected":true}]'])
  })
})

describe('a drag of a node', () => {
  it('moves the element in each frame, and gives one change at the end', () => {
    const p = pane({ nodes: ab(), scale: 2 })
    p.state.setViewport({ x: 0, y: 0, zoom: 2 })
    p.down(p.node('a'), 20, 30)
    const move = p.move(60, 50)
    expect(move.defaultPrevented).toBe(true)
    // (60 - 20) / 2 / 2 and (50 - 30) / 2 / 2: the frame did not run yet.
    expect(p.node('a').style.transform).toBe('')
    p.move(100, 70)
    p.frame()
    expect(p.node('a').style.transform).toBe('translate(20px, 10px)')
    expect([...p.state.liveIds]).toEqual(['a'])
    expect(p.take()).toEqual(['nodes [{"id":"a","type":"select","selected":true}]'])
    // The last move has no frame yet: the release runs it.
    p.move(140, 70)
    p.up(140, 70)
    expect(p.take()).toEqual([
      'record ',
      'nodes [{"type":"position","id":"a","position":{"x":30,"y":10},"dragging":false}]',
      'announce "moved" ["a"]',
    ])
    expect(p.node('a').style.transform).toBe('translate(0px)')
    expect(p.state.liveIds.size).toBe(0)
  })

  it('moves each selected node, with the nodes in it, and gives no change for no move', () => {
    const p = pane({
      nodes: [
        placed('g', 100, 0, { selected: true, height: 100 }),
        placed('k', 5, 5, { parentId: 'g', selected: true }),
        placed('kk', 5, 5, { parentId: 'k' }),
        placed('fixed', 300, 0, { selected: true, draggable: false }),
        placed('other', 400, 0),
        placed('b', 300, 100, { selected: true }),
      ],
    })
    p.down(p.node('b'), 20, 30)
    p.move(30, 30)
    p.frame()
    expect([...p.state.liveIds]).toEqual(['g', 'k', 'kk', 'b'])
    expect(p.node('kk').style.transform).toBe('translate(120px, 10px)')
    p.move(20, 30)
    p.up(20, 30)
    expect(p.take()).toEqual([])
    p.down(p.node('b'), 20, 30)
    p.move(20, 40)
    p.up(20, 40)
    expect(p.take()).toEqual([
      'record ',
      'nodes [{"type":"position","id":"g","position":{"x":100,"y":10},"dragging":false},{"type":"position","id":"b","position":{"x":300,"y":110},"dragging":false}]',
      'announce "moved" ["g","b"]',
    ])
  })

  it('does not move a node that is not draggable', () => {
    for (const [nodes, host] of [
      [[placed('a', 0, 0, { draggable: false })], {}],
      [ab(), { nodesDraggable: false }],
    ] as const) {
      const p = pane({ nodes: [...nodes], host })
      p.down(p.node('a'), 20, 30)
      p.move(100, 100)
      p.frame()
      p.up(100, 100)
      expect(p.take()).toEqual([])
    }
  })

  it('selects no node when the elements are not selectable', () => {
    const p = pane({ nodes: ab(), host: { elementsSelectable: false } })
    p.down(p.node('a'), 20, 30)
    p.move(40, 30)
    p.up(40, 30)
    expect(p.take()).toHaveLength(3)
  })

  it('keeps the selection for a drag with Shift', () => {
    const [a, b] = ab()
    const p = pane({ nodes: [a!, { ...b!, selected: true }] })
    p.down(p.node('a'), 20, 30, SHIFT)
    p.move(40, 30)
    expect(p.take()).toEqual(['nodes [{"id":"a","type":"select","selected":true}]'])
  })

  it('snaps to the grid, and stays in the parent', () => {
    const p = pane({
      nodes: [
        placed('g', 0, 0, { width: 200, height: 100 }),
        placed('k', 10, 10, { parentId: 'g', extent: 'parent' }),
      ],
      host: { snapGrid: [20, 20] },
    })
    const drop = (x: number, y: number) => {
      p.down(p.node('k'), 0, 0)
      p.move(x, y)
      p.up(x, y)
      return p.take().find(line => line.includes('position'))
    }
    expect(drop(34, 24)).toContain('"position":{"x":40,"y":40}')
    expect(drop(500, 500)).toContain('"position":{"x":100,"y":60}')
    expect(drop(-500, -500)).toContain('"position":{"x":0,"y":0}')
  })

  it('snaps to the sides of the other nodes, and shows the helper lines', () => {
    const p = pane({
      nodes: [placed('g', 0, 0), placed('k', 5, 60, { parentId: 'g' }), placed('b', 300, 200)],
      host: { helperLines: true },
    })
    p.down(p.node('g'), 0, 0)
    p.move(296, 100)
    p.frame()
    expect(p.state.helperLines).toEqual({ vertical: 300, horizontal: undefined })
    expect(p.node('g').style.transform).toBe('translate(300px, 100px)')
    // The node in the group is at 305, 160: it makes no line.
    expect(p.node('k').style.transform).toBe('translate(305px, 160px)')
    p.move(150, 100)
    p.frame()
    expect(p.state.helperLines).toBeNull()
    p.move(150, 204)
    p.frame()
    expect(p.state.helperLines).toMatchObject({ horizontal: 200 })
    p.up(150, 204)
    expect(p.state.helperLines).toBeNull()
    expect(p.take().at(-2)).toContain('"position":{"x":150,"y":200}')
  })

  it('shows no helper line for more than one node', () => {
    const p = pane({
      nodes: [
        placed('a', 0, 0, { selected: true }),
        placed('b', 0, 100, { selected: true }),
        placed('c', 300, 200),
      ],
      host: { helperLines: true },
    })
    p.down(p.node('a'), 0, 0)
    p.move(299, 100)
    p.frame()
    expect(p.state.helperLines).toBeNull()
  })

  it('ends with no change after Escape, a cancel or a second finger', () => {
    for (const end of ['escape', 'cancel', 'finger'] as const) {
      const p = pane({ nodes: [placed('a', 0, 0, { selected: true })] })
      p.down(p.node('a'), 20, 30, TOUCH)
      p.move(100, 100)
      p.frame()
      expect(p.node('a').style.transform).toBe('translate(80px, 70px)')
      if (end === 'escape') p.key('Escape')
      if (end === 'cancel') p.pointer('pointercancel', document, 100, 100)
      if (end === 'finger') p.down(p.pane, 300, 300, { ...TOUCH, pointerId: 2 })
      expect(p.node('a').style.transform).toBe('translate(0px)')
      p.key('Enter')
      p.move(200, 200)
      p.frame()
      p.up(200, 200)
      expect(p.state.liveIds.size).toBe(0)
      expect(p.take()).toEqual([])
    }
  })

  it('does not select after Escape with no move', () => {
    const p = pane({ nodes: ab() })
    p.down(p.node('a'), 20, 30)
    p.key('Escape')
    p.move(100, 100)
    p.frame()
    p.up(100, 100)
    expect(p.take()).toEqual([])
  })
})

describe('a resize', () => {
  const resize = (control: string, dx: number, dy: number, extra = {}) => {
    const p = pane({
      nodes: [placed('g', 100, 50), placed('a', 10, 20, { parentId: 'g', ...extra })],
    })
    p.down(p.node('a', `.${control}`), 0, 0)
    expect(document.activeElement).toBe(p.node('a'))
    p.move(dx, dy)
    p.frame()
    const { width, height, transform } = p.node('a').style
    p.up(dx, dy)
    return { style: [width, height, transform], log: p.take(), p }
  }

  it('gives the size, and the position for the top and the left side', () => {
    expect(resize('bottom-right', 30, 20)).toMatchObject({
      style: ['130px', '60px', 'translate(110px, 70px)'],
      log: [
        'record ',
        'nodes [{"type":"dimensions","id":"a","dimensions":{"width":130,"height":60},"resizing":false,"setAttributes":true}]',
        'announce "resized" ["a"]',
      ],
    })
    const topLeft = resize('top-left', 30, -20)
    expect(topLeft.style).toEqual(['70px', '60px', 'translate(140px, 50px)'])
    expect(topLeft.log[1]).toContain('{"type":"position","id":"a","position":{"x":40,"y":0}}')
    expect(resize('right', 30, 20).style.slice(0, 2)).toEqual(['130px', '40px'])
    expect(resize('bottom', 30, 20).style.slice(0, 2)).toEqual(['100px', '60px'])
  })

  it('stays in the limits of the resizer, and has 10 as the default minimum', () => {
    expect(resize('bottom-right', -500, 500).style.slice(0, 2)).toEqual(['20px', '90px'])
    expect(resize('bottom-right', 5000, -500).style.slice(0, 2)).toEqual(['5100px', '10px'])
  })

  it('puts the element back at the end, and gives no change for no resize', () => {
    const { p } = resize('bottom-right', 30, 20)
    expect(p.node('a').style.width).toBe('100px')
    expect(p.node('a').style.transform).toBe('translate(110px, 70px)')
    expect(p.state.peekLive('a')).toBeNull()
    expect(resize('right', 0, 20).log).toEqual([])
    const free = resize('right', 30, 0, { width: undefined, height: undefined, initialHeight: 40 })
    expect([free.p.node('a').style.width, free.p.node('a').style.height]).toEqual(['', '40px'])
  })

  it('ends with no change after Escape', () => {
    const p = pane({ nodes: ab() })
    p.down(p.node('a', '.right'), 0, 0)
    p.move(50, 0)
    p.frame()
    p.key('Escape')
    expect(p.node('a').style.width).toBe('100px')
    p.move(90, 0)
    p.frame()
    p.up(90, 0)
    expect(p.node('a').style.width).toBe('100px')
    expect(p.take()).toEqual([])
  })
})

describe('a selection box', () => {
  it('selects the nodes in the box, and gives a change only for a new selection', () => {
    const p = pane({
      nodes: [placed('a', 0, 0), placed('b', 300, 100), placed('h', 5, 5, { hidden: true })],
      edges: [{ ...EDGE, selected: true }],
    })
    p.down(p.pane, 510, 220, SHIFT)
    expect(p.state.selectionRect).toEqual({ x: 500, y: 200, width: 0, height: 0 })
    p.move(300, 100)
    p.frame()
    expect(p.state.selectionRect).toEqual({ x: 290, y: 80, width: 210, height: 120 })
    expect(p.take()).toEqual([
      'nodes [{"id":"b","type":"select","selected":true}]',
      'edges [{"id":"e","type":"select","selected":false}]',
    ])
    p.move(290, 90)
    p.frame()
    expect(p.take()).toEqual([])
    p.move(10, 20)
    p.up(10, 20)
    expect(p.take()[0]).toBe(
      'nodes [{"id":"a","type":"select","selected":true},{"id":"b","type":"select","selected":true}]',
    )
    expect(p.state.selectionRect).toBeNull()
  })

  it('needs the whole node in the box, on each side', () => {
    const nodes = [placed('a', 100, 100)]
    for (const [x1, y1, x2, y2, found] of [
      [100, 100, 200, 140, true],
      [101, 100, 200, 140, false],
      [100, 101, 200, 140, false],
      [100, 100, 199, 140, false],
      [100, 100, 200, 139, false],
    ] as const) {
      const p = pane({ nodes })
      p.down(p.pane, 10 + x1, 20 + y1, SHIFT)
      p.move(10 + x2, 20 + y2)
      p.up(10 + x2, 20 + y2)
      expect(p.take().some(line => line.startsWith('nodes'))).toBe(found)
    }
  })

  it('starts after a long press of a finger, and stops the pan', () => {
    vi.useFakeTimers()
    const p = pane({ nodes: ab() })
    p.down(p.pane, 510, 220, TOUCH)
    vi.advanceTimersByTime(LONG_PRESS_MS - 1)
    expect(p.state.selectionRect).toBeNull()
    vi.advanceTimersByTime(1)
    expect(p.state.selectionRect).not.toBeNull()
    expect(p.take()).toEqual(['pan false'])
    const touchmove = new Event('touchmove', { bubbles: true })
    let reached = 0
    p.pane.addEventListener('touchmove', () => reached++)
    p.pane.dispatchEvent(touchmove)
    expect(reached).toBe(0)
    p.key('Escape')
    expect(p.state.selectionRect).toBeNull()
    expect(p.take()).toEqual(['pan true'])
    p.pane.dispatchEvent(new Event('touchmove', { bubbles: true }))
    expect(reached).toBe(1)
    p.move(300, 100)
    p.frame()
    p.up(300, 100)
    expect(p.take()).toEqual([])
  })

  it('ends with no move: the box goes away, and the pan starts again', () => {
    vi.useFakeTimers()
    const p = pane({ nodes: ab() })
    p.down(p.pane, 510, 220, TOUCH)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    p.up(510, 220)
    expect(p.state.selectionRect).toBeNull()
    expect(p.take()).toEqual(['pan false', 'pan true'])
    p.down(p.pane, 510, 220, SHIFT)
    p.up(510, 220)
    expect(p.state.selectionRect).toBeNull()
  })

  it('does not start when the finger moves, or goes up, before the time', () => {
    vi.useFakeTimers()
    const p = pane({ nodes: ab() })
    p.down(p.pane, 510, 220, TOUCH)
    // Less than 4 pixels is no move for a finger.
    p.move(513, 220)
    p.move(514, 220)
    vi.advanceTimersByTime(1000)
    p.up(514, 220)
    p.down(p.pane, 510, 220, TOUCH)
    p.up(510, 220)
    vi.advanceTimersByTime(1000)
    p.down(p.pane, 510, 220, TOUCH)
    p.key('Escape')
    vi.advanceTimersByTime(1000)
    p.up(510, 220)
    p.down(p.pane, 510, 220)
    vi.advanceTimersByTime(1000)
    p.up(510, 220)
    expect(p.state.selectionRect).toBeNull()
    expect(p.take()).toEqual([])
  })

  it('does not start for a finger with Shift before the long press', () => {
    vi.useFakeTimers()
    const p = pane({ nodes: ab() })
    p.down(p.pane, 510, 220, { ...TOUCH, ...SHIFT })
    expect(p.state.selectionRect).toBeNull()
  })
})

describe('a connection', () => {
  const start = (options: Partial<PaneOptions> = {}) => {
    const p = pane({ nodes: ab(), edges: [EDGE], ...options })
    p.down(p.node('a', '.source'), 110, 40)
    return p
  }

  it('snaps to the handle under the pointer, and connects at the release', () => {
    const p = start()
    expect(document.activeElement).toBe(p.pane)
    p.hoverHandle(p.node('b', '.target'))
    p.move(300, 140)
    p.frame()
    expect(p.state.connection).toEqual({
      from: { x: 101, y: 20.5 },
      fromPosition: 'right',
      to: { x: 300, y: 120.5 },
      toPosition: 'left',
      valid: true,
    })
    expect(p.node('b', '.target').classList.contains('spline-handle-valid')).toBe(true)
    p.up(300, 140)
    expect(p.state.connection).toBeNull()
    expect(p.node('b', '.target').className).toBe('spline-handle target connectable')
    expect(p.take()).toEqual([
      'record ',
      'connect {"source":"a","sourceHandle":null,"target":"b","targetHandle":null}',
      'announce "connected" ["a","b"]',
    ])
  })

  it('goes from a target to a source too', () => {
    const p = pane({ nodes: ab() })
    p.down(p.node('b', '.target'), 310, 140)
    p.hoverHandle(p.node('a', '.source'))
    p.move(110, 40)
    p.up(110, 40)
    expect(p.take()[1]).toBe(
      'connect {"source":"a","sourceHandle":null,"target":"b","targetHandle":null}',
    )
  })

  it('snaps to a near handle: 20 pixels, and more for a finger', () => {
    const p = start()
    // The handle is at 300, 120.5 in the flow: 310, 140.5 on the page.
    p.move(292, 140)
    p.frame()
    expect(p.state.connection).toMatchObject({ valid: true, toPosition: 'left' })
    expect(p.node('b', '.target').classList.contains('spline-handle-valid')).toBe(true)
    p.move(288, 140)
    p.frame()
    expect(p.state.connection).toMatchObject({ to: { x: 278, y: 120 }, valid: null })
    expect(p.node('b', '.target').className).toBe('spline-handle target connectable')
    p.up(288, 140)
    expect(p.take()).toEqual([])
    p.down(p.node('a', '.source'), 110, 40, TOUCH)
    p.move(288, 140)
    p.frame()
    expect(p.state.connection).toMatchObject({ valid: true })
  })

  it('points the free end away from the start', () => {
    const sides = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }
    for (const [side, opposite] of Object.entries(sides)) {
      const nodes = [
        placed('a', 0, 0, {
          handles: [{ type: 'source', position: side as never, x: 0, y: 0, width: 1, height: 1 }],
        }),
      ]
      const p = pane({ nodes })
      p.down(p.node('a', '.source'), 10, 20)
      p.move(500, 300)
      p.frame()
      expect(p.state.connection).toMatchObject({ fromPosition: side, toPosition: opposite })
    }
  })

  it('refuses a handle of the same type, the same handle, and what the host refuses', () => {
    const asked: string[] = []
    const p = start({
      host: {
        isValidConnection: connection => {
          asked.push(connection.target)
          return false
        },
      },
    })
    const validity = (element: Element) => {
      p.hoverHandle(element)
      p.move(400 + asked.length, 300 + Math.random())
      p.frame()
      return p.state.connection?.valid
    }
    expect(validity(p.node('b', '.source'))).toBe(false)
    expect(validity(p.node('a', '.source'))).toBe(false)
    expect(validity(p.node('a', '.target'))).toBe(false)
    expect(asked).toEqual([])
    p.node('b', '.target').classList.remove('connectable')
    expect(validity(p.node('b', '.target'))).toBe(false)
    expect(asked).toEqual([])
    p.node('b', '.target').classList.add('connectable')
    expect(validity(p.node('b', '.target'))).toBe(false)
    expect(asked).toEqual(['b'])
    expect(p.node('b', '.target').classList.contains('spline-handle-invalid')).toBe(true)
    p.up(400, 300)
    expect(p.take()).toEqual([])
  })

  it('starts only on a handle that connects, in a flow that connects', () => {
    const p = pane({ nodes: ab(), host: { nodesConnectable: false } })
    p.down(p.node('a', '.source'), 110, 40)
    p.move(300, 140)
    p.frame()
    expect(p.state.connection).toBeNull()
    expect([...p.state.liveIds]).toEqual(['a'])
    p.key('Escape')
    p.up(300, 140)
    const q = pane({ nodes: ab() })
    q.node('a', '.source').classList.remove('connectable')
    q.down(q.node('a', '.source'), 110, 40)
    q.move(300, 140)
    q.frame()
    expect(q.state.connection).toBeNull()
  })

  it('reconnects an end of an edge', () => {
    const p = pane({ nodes: [...ab(), placed('c', 300, 200)], edges: [EDGE] })
    p.down(p.find('.end-target'), 310, 140)
    p.hoverHandle(p.node('c', '.target'))
    p.move(310, 240)
    p.up(310, 240)
    expect(p.take()).toEqual([
      'record ',
      'reconnect "e" {"source":"a","sourceHandle":null,"target":"c","targetHandle":null}',
      'announce "connected" ["a","c"]',
    ])
    p.down(p.find('.end-source'), 110, 40)
    p.hoverHandle(p.node('c', '.source'))
    p.move(400, 240)
    p.up(400, 240)
    expect(p.take()[1]).toBe(
      'reconnect "e" {"source":"c","sourceHandle":null,"target":"b","targetHandle":null}',
    )
  })

  it('does nothing for an end of an edge that is gone, or in a flow that does not connect', () => {
    const p = pane({ nodes: ab(), edges: [EDGE] })
    p.state.setEdges([])
    const q = pane({ nodes: ab(), edges: [EDGE], host: { nodesConnectable: false } })
    for (const each of [p, q]) {
      each.down(each.find('.end-target'), 310, 140)
      each.move(200, 100)
      each.frame()
      expect(each.state.connection).toBeNull()
      each.up(200, 100)
      expect(each.take()).toEqual([])
    }
  })

  it('connects the handle with the id of the element', () => {
    const handle = (type: 'source' | 'target', id: string, y: number) => ({
      type,
      id,
      position: (type === 'source' ? 'right' : 'left') as never,
      x: type === 'source' ? 100 : 0,
      y,
      width: 1,
      height: 1,
    })
    const p = pane({
      nodes: [
        placed('a', 0, 0, { handles: [handle('source', 's1', 5), handle('source', 's2', 30)] }),
        placed('b', 300, 100, { handles: [handle('target', 't1', 5), handle('target', 't2', 30)] }),
      ],
    })
    p.node('a', '.source').setAttribute('data-handleid', 's2')
    p.down(p.node('a', '.source'), 110, 50)
    // No handle under the pointer: the nearest one is t2, which has no element here.
    p.move(310, 150)
    p.up(310, 150)
    expect(p.take()[1]).toBe(
      'connect {"source":"a","sourceHandle":"s2","target":"b","targetHandle":"t2"}',
    )
  })

  it('ends after Escape, and gives nothing with no move', () => {
    const p = start()
    p.hoverHandle(p.node('b', '.target'))
    p.move(300, 140)
    p.frame()
    p.key('Escape')
    expect(p.state.connection).toBeNull()
    expect(p.node('b', '.target').className).toBe('spline-handle target connectable')
    p.move(301, 140)
    p.frame()
    p.up(301, 140)
    p.down(p.node('a', '.source'), 110, 40)
    p.up(110, 40)
    expect(p.take()).toEqual([])
  })
})

describe('a gesture in a flow with a pan, a zoom and a scaled page', () => {
  /** A page point of the flow point `x`, `y`: the zoom is 2, and the page scale is 3. */
  const page = (x: number, y: number) => [10 + (x * 2 + 40) * 3, 20 + (y * 2 - 30) * 3] as const
  const view = (options: PaneOptions) => {
    const p = pane({ scale: 3, ...options })
    p.state.setViewport({ x: 40, y: -30, zoom: 2 })
    return p
  }

  it('resizes in flow units, and keeps the size of the gesture for a render', () => {
    const p = view({ nodes: [placed('a', 5, 7, { height: undefined, initialHeight: 40 })] })
    expect(p.down(p.node('a', '.bottom-right'), ...page(105, 47)).defaultPrevented).toBe(true)
    p.move(...page(115, 52))
    p.frame()
    expect(p.state.peekLive('a')).toEqual({
      position: { x: 5, y: 7 },
      size: { width: 110, height: 45 },
    })
    p.up(...page(115, 52))
    expect(p.node('a').style.height).toBe('40px')
    expect(p.node('a').style.transform).toBe('translate(5px, 7px)')
    expect(p.take()[1]).toContain('{"width":110,"height":45}')
  })

  it('gives a position change for a move of only one side, and no transform of a culled node', () => {
    const p = view({ nodes: [placed('a', 0, 0), placed('b', 300, 0, { selected: true })] })
    p.node('b').remove()
    const down = (control: string) => p.down(p.node('a', `.${control}`), ...page(0, 0))
    down('top-left')
    p.move(...page(0, -10))
    p.up(...page(0, -10))
    expect(p.take()[1]).toContain('"position":{"x":0,"y":-10}')
    p.state.setNodes([
      placed('a', 0, 0, { selected: true }),
      placed('b', 300, 0, { selected: true }),
    ])
    p.down(p.node('a'), ...page(0, 0))
    p.move(...page(8, 0))
    p.frame()
    expect([...p.state.liveIds]).toEqual(['a', 'b'])
    p.up(...page(8, 0))
    expect(p.take()[1]).toContain('"id":"b","position":{"x":308,"y":0}')
  })

  it('draws the box in the pane, and compares it with the nodes in flow units', () => {
    const p = view({ nodes: [placed('a', 50, 60), placed('b', 300, 100)] })
    p.down(p.pane, ...page(49, 59), SHIFT)
    p.move(...page(151, 101))
    p.frame()
    expect(p.state.selectionRect).toEqual({ x: 138, y: 88, width: 204, height: 84 })
    expect(p.take()).toEqual(['nodes [{"id":"a","type":"select","selected":true}]'])
    // Two boxes with one node each: the second one is another selection.
    p.up(...page(151, 101))
    p.down(p.pane, ...page(299, 99), SHIFT)
    p.move(...page(401, 141))
    p.up(...page(401, 141))
    expect(p.take()).toEqual([
      'pan true',
      'nodes [{"id":"b","type":"select","selected":true}]',
      'pan true',
    ])
  })

  it('snaps a connection within a radius of the screen', () => {
    const p = view({ nodes: ab() })
    p.down(p.node('a', '.source'), ...page(100, 20))
    // 20 pixels of the screen are 10 units at zoom 2. The handle is at 300, 120.5.
    p.move(...page(291, 120))
    p.frame()
    expect(p.state.connection?.valid).toBe(true)
    p.move(...page(289, 120))
    p.frame()
    expect(p.state.connection).toMatchObject({ to: { x: 289, y: 120 }, valid: null })
  })

  it('snaps to a helper line within 6 pixels of the screen, from the place of the node', () => {
    const p = view({
      nodes: [placed('a', 20, 30), placed('b', 300, 200)],
      host: { helperLines: true },
    })
    p.down(p.node('a'), ...page(0, 0))
    p.move(...page(277, 167))
    p.frame()
    expect(p.node('a').style.transform).toBe('translate(300px, 200px)')
    p.move(...page(276, 166))
    p.frame()
    expect(p.node('a').style.transform).toBe('translate(296px, 196px)')
    expect(p.state.helperLines).toBeNull()
  })
})

describe('the ends of a gesture', () => {
  it('lets the last frame and the timer run no more after the end', () => {
    vi.useFakeTimers()
    const p = pane({ nodes: ab() })
    p.down(p.pane, 510, 220, TOUCH)
    p.key('Escape')
    vi.advanceTimersByTime(1000)
    expect(p.state.selectionRect).toBeNull()
    p.up(510, 220)
    p.down(p.pane, 510, 220, TOUCH)
    p.move(520, 220)
    vi.advanceTimersByTime(1000)
    expect(p.state.selectionRect).toBeNull()
    p.up(520, 220)
    p.down(p.pane, 510, 220, TOUCH)
    p.up(510, 220)
    p.down(p.node('a'), 20, 30, TOUCH)
    vi.advanceTimersByTime(1000)
    expect(p.state.selectionRect).toBeNull()
    p.up(20, 30)
    p.take()
    // A drag that ends in the middle of a frame: the next gesture starts fresh.
    p.down(p.node('a'), 20, 30)
    p.move(80, 30)
    p.pointer('pointercancel', document, 80, 30)
    p.frame()
    expect(p.state.liveIds.size).toBe(0)
    expect(p.node('a').style.transform).toBe('translate(0px)')
  })

  it('starts the pan again after a box, and ends the box of a second finger', () => {
    vi.useFakeTimers()
    const p = pane({ nodes: ab() })
    p.down(p.pane, 510, 220, TOUCH)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    p.up(510, 220)
    p.down(p.pane, 510, 220, TOUCH)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    p.move(500, 220)
    p.up(500, 220)
    p.down(p.pane, 510, 220, TOUCH)
    vi.advanceTimersByTime(LONG_PRESS_MS)
    p.down(p.pane, 300, 220, { ...TOUCH, pointerId: 2 })
    expect(p.state.selectionRect).toBeNull()
    // The first finger has no gesture now, so a new press starts one.
    p.down(p.node('a'), 20, 30, { ...TOUCH, pointerId: 3 })
    p.up(20, 30, { pointerId: 3 })
    expect(p.take()).toEqual([
      'pan false',
      'pan true',
      'pan false',
      'pan true',
      'pan false',
      'pan true',
      'nodes [{"id":"a","type":"select","selected":true}]',
    ])
  })

  it('takes the handles of an edge for a reconnect, and the ids of the handles', () => {
    const handle = (type: 'source' | 'target', id: string) => ({
      type,
      id,
      position: (type === 'source' ? 'right' : 'left') as never,
      x: type === 'source' ? 100 : 0,
      y: 20,
      width: 1,
      height: 1,
    })
    const nodes = [
      placed('a', 0, 0, { handles: [handle('source', 's'), handle('target', 'in')] }),
      placed('b', 300, 100, { handles: [handle('target', 't'), handle('source', 'out')] }),
    ]
    const edge = { ...EDGE, sourceHandle: 's', targetHandle: 't' }
    const p = pane({ nodes, edges: [edge] })
    p.node('b', '.target').setAttribute('data-handleid', 't')
    p.node('a', '.source').setAttribute('data-handleid', 's')
    p.down(p.find('.end-target'), 310, 140)
    p.move(309, 141)
    p.move(311, 141)
    p.frame()
    expect(p.node('b', '.target').classList.contains('spline-handle-valid')).toBe(true)
    p.up(311, 141)
    p.down(p.find('.end-source'), 110, 40)
    p.move(111, 41)
    p.up(111, 41)
    expect(p.take().filter(line => line.startsWith('reconnect'))).toEqual([
      'reconnect "e" {"source":"a","sourceHandle":"s","target":"b","targetHandle":"t"}',
      'reconnect "e" {"source":"a","sourceHandle":"s","target":"b","targetHandle":"t"}',
    ])
  })

  it('shows no line for a node that went away, and keeps a child of an unknown parent free', () => {
    const p = pane({ nodes: ab() })
    p.down(p.node('a', '.source'), 110, 40)
    p.state.setNodes([])
    p.move(200, 100)
    p.frame()
    expect(p.state.connection).toBeNull()
    p.up(200, 100)
    p.down(p.node('a', '.right'), 0, 0)
    p.move(20, 0)
    p.up(20, 0)
    expect(p.take()).toEqual([])
    const warn = vi.spyOn(console, 'warn').mockReturnValue()
    const q = pane({ nodes: [placed('k', 0, 0, { parentId: 'gone', extent: 'parent' })] })
    q.down(q.node('k'), 0, 0)
    q.move(-50, 0)
    q.up(-50, 0)
    warn.mockRestore()
    expect(q.take()[2]).toContain('"position":{"x":-50,"y":0}')
  })
})
