import Component from '@glimmer/component'
import { modifier } from 'ember-modifier'
import type { NodeBase, XYPosition } from '@spline-ts/core'
import { t } from '../i18n.ts'
import { messages } from '../messages.ts'
import type { FlowApi } from './flow.gts'

/** An item of the palette: the type and the data of the node that it adds. */
export interface PaletteItem {
  type: string
  /** The text of the item. */
  label: string
  /** The data of the new node. */
  data?: Record<string, unknown>
  /** A short text under the label. */
  description?: string
}

export interface PaletteSignature<NodeType extends NodeBase> {
  Element: HTMLDivElement
  Args: {
    /** The flow, as `Flow` yields it. */
    flow: FlowApi<NodeType>
    items: readonly PaletteItem[]
    /** The accessible name of the list. Default "Nodes". */
    label?: string
    /** Makes the node of a drop. The default makes a node of the type and the data of the item. */
    createNode?: (item: PaletteItem, position: XYPosition, id: string) => NodeType
  }
}

/** Shorter moves (in pixels) are a tap: it adds the node in the middle of the view. */
const TAP_DISTANCE = 4

/** Undo and redo work in the palette too: it is a part of the editor. */
function historyAction(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!event.ctrlKey && !event.metaKey) return null
  const key = event.key.toLowerCase()
  if (key === 'y') return 'redo'
  if (key !== 'z') return null
  return event.shiftKey ? 'redo' : 'undo'
}

/** Adds the element that follows the pointer in a drag of an item. */
function addGhost(doc: Document, label: string): HTMLElement {
  const ghost = doc.createElement('div')
  ghost.className = 'spline-palette-ghost'
  ghost.textContent = label
  doc.body.append(ghost)
  return ghost
}

/**
 * The palette (WI-10): a list of items. A drag of an item to the pane drops a new node there,
 * with a mouse, a pen or a finger (Pointer Events, not the drag and drop of HTML, which has no
 * touch). Enter, Space or a tap on an item adds the node in the middle of the view. Each add is
 * one step of the history.
 */
export default class Palette<NodeType extends NodeBase> extends Component<
  PaletteSignature<NodeType>
> {
  #item(target: EventTarget | null): PaletteItem | undefined {
    if (!(target instanceof Element)) return undefined
    const index = target.closest('[data-index]')?.getAttribute('data-index')
    return index === null || index === undefined ? undefined : this.args.items[Number(index)]
  }

  #add(item: PaletteItem, at: XYPosition | null): void {
    const flow = this.args.flow
    const id = flow.uniqueId(item.type)
    const position = at ?? flow.viewCenter()
    const corner = { x: Math.round(position.x - 48), y: Math.round(position.y - 16) }
    const node =
      this.args.createNode?.(item, corner, id) ??
      ({ id, type: item.type, position: corner, data: { ...item.data } } as unknown as NodeType)
    flow.addNodes([node])
  }

  listen = modifier((root: HTMLElement) => {
    const doc = root.ownerDocument
    let drag: {
      item: PaletteItem
      pointerId: number
      start: XYPosition
      ghost: HTMLElement | null
    } | null = null

    const end = () => {
      drag?.ghost?.remove()
      drag = null
      doc.removeEventListener('pointermove', onMove)
      doc.removeEventListener('pointerup', onUp)
      doc.removeEventListener('pointercancel', onCancel)
    }
    const onMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return
      const far =
        Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) > TAP_DISTANCE
      if (far) drag.ghost ??= addGhost(doc, drag.item.label)
      if (drag.ghost)
        drag.ghost.style.transform = `translate(${event.clientX}px,${event.clientY}px)`
    }
    const onUp = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return
      const { item, ghost } = drag
      end()
      if (!ghost) {
        this.#add(item, null)
        return
      }
      const point = { x: event.clientX, y: event.clientY }
      if (this.args.flow.containsScreenPoint(point))
        this.#add(item, this.args.flow.screenToFlowPosition(point))
    }
    const onCancel = () => end()
    const onDown = (event: PointerEvent) => {
      const item = this.#item(event.target)
      if (!item || (event.pointerType === 'mouse' && event.button !== 0)) return
      event.preventDefault()
      end()
      drag = {
        item,
        pointerId: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        ghost: null,
      }
      doc.addEventListener('pointermove', onMove)
      doc.addEventListener('pointerup', onUp)
      doc.addEventListener('pointercancel', onCancel)
    }
    const onKey = (event: KeyboardEvent) => {
      const history = historyAction(event)
      if (history) {
        event.preventDefault()
        this.args.flow[history]()
        return
      }
      if (event.key !== 'Enter' && event.key !== ' ') return
      const item = this.#item(event.target)
      if (!item) return
      event.preventDefault()
      this.#add(item, null)
    }
    root.addEventListener('pointerdown', onDown)
    root.addEventListener('keydown', onKey)
    return () => {
      end()
      root.removeEventListener('pointerdown', onDown)
      root.removeEventListener('keydown', onKey)
    }
  })

  <template>
    <div
      class='spline-palette spline-nopan'
      role='list'
      aria-label={{if @label @label (t messages.paletteLabel)}}
      data-test-spline-palette
      {{this.listen}}
      ...attributes
    >
      {{#each @items as |item index|}}
        <div role='listitem'>
          <button
            type='button'
            class='spline-palette-item'
            data-index={{index}}
            data-type={{item.type}}
            data-test-spline-palette-item
          ><span
              class='spline-palette-label'
              data-test-spline-palette-label
            >{{item.label}}</span>{{#if item.description}}<span
                class='spline-palette-description'
              >{{item.description}}</span>{{/if}}</button>
        </div>
      {{/each}}
    </div>
  </template>
}
