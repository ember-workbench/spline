// @vitest-environment jsdom
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { exportSvg, type ImportedEdge, type ImportedNode } from '@spline-ts/io'

function parseSvg(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0)
  return doc
}

/** Each element of the document, with the root. */
function elements(doc: Document): Element[] {
  return [...doc.getElementsByTagName('*')]
}

function expectSafe(doc: Document): void {
  for (const element of elements(doc)) {
    const name = element.localName.toLowerCase()
    expect(name).not.toBe('script')
    expect(name).not.toBe('foreignobject')
    for (const attribute of element.getAttributeNames()) {
      expect(attribute.toLowerCase().startsWith('on')).toBe(false)
      expect(element.getAttribute(attribute)?.toLowerCase()).not.toContain('javascript:')
    }
  }
}

const nodes: ImportedNode[] = [
  { id: 'a', position: { x: 0, y: 0 }, width: 100, height: 40, data: { label: 'Start' } },
  { id: 'b', position: { x: 0, y: 200 }, width: 100, height: 40, data: { label: 'End' } },
]
const edges: ImportedEdge[] = [{ id: 'a-b', source: 'a', target: 'b', data: { label: 'go' } }]

describe('exportSvg', () => {
  it('writes a standalone SVG with a rect and a label for each node', () => {
    const svg = exportSvg(nodes, edges)
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
    const doc = parseSvg(svg)
    const root = doc.documentElement
    expect(root.getAttribute('viewBox')).toBe('-20 -20 140 280')
    expect(root.getAttribute('width')).toBe('140')
    expect(root.getAttribute('height')).toBe('280')
    expect(doc.querySelectorAll('[data-node-id] rect')).toHaveLength(2)
    expect(doc.querySelector('[data-node-id="a"] text')?.textContent).toBe('Start')
  })

  it('draws each edge as a bezier path from the bottom to the top handle', () => {
    const doc = parseSvg(exportSvg(nodes, edges))
    const path = doc.querySelector('[data-edge-id="a-b"] path')
    expect(path?.getAttribute('d')).toBe('M50,40 C50,120 50,120 50,200')
    expect(doc.querySelector('[data-edge-id="a-b"] text')?.textContent).toBe('go')
  })

  it('uses the straight and the smoothstep paths on request', () => {
    const straight = parseSvg(exportSvg(nodes, edges, { edgePath: 'straight' }))
    expect(straight.querySelector('[data-edge-id="a-b"] path')?.getAttribute('d')).toBe(
      'M 50,40L 50,200',
    )
    const step = parseSvg(exportSvg(nodes, edges, { edgePath: 'smoothstep' }))
    expect(step.querySelector('[data-edge-id="a-b"] path')?.getAttribute('d')).toMatch(/^M/)
  })

  it('places the children of a group at the absolute position', () => {
    const doc = parseSvg(
      exportSvg(
        [
          {
            id: 'g',
            type: 'group',
            position: { x: 100, y: 100 },
            width: 200,
            height: 100,
            data: {},
          },
          { id: 'c', parentId: 'g', position: { x: 10, y: 10 }, width: 50, height: 20, data: {} },
        ],
        [],
      ),
    )
    expect(doc.querySelector('[data-node-id="c"]')?.getAttribute('transform')).toBe(
      'translate(110,110)',
    )
    const order = [...doc.querySelectorAll('[data-node-id]')].map(g =>
      g.getAttribute('data-node-id'),
    )
    expect(order).toEqual(['g', 'c'])
  })

  it('takes the SVG of a node from nodeSvg', () => {
    const doc = parseSvg(
      exportSvg(nodes, [], {
        nodeSvg: node => (node.id === 'a' ? '<circle cx="50" cy="20" r="20"/>' : undefined),
      }),
    )
    expect(doc.querySelectorAll('[data-node-id="a"] circle')).toHaveLength(1)
    expect(doc.querySelectorAll('[data-node-id="a"] rect')).toHaveLength(0)
    expect(doc.querySelectorAll('[data-node-id="b"] rect')).toHaveLength(1)
  })

  it('refuses unsafe SVG from nodeSvg', () => {
    for (const fragment of [
      '<script>alert(1)</script>',
      '<rect onload="x()"/>',
      '<foreignObject><div/></foreignObject>',
      '<a href="javascript:x()"><rect/></a>',
    ]) {
      expect(() => exportSvg(nodes, [], { nodeSvg: () => fragment })).toThrow(/unsafe/)
    }
  })

  it('refuses an animation of a link from nodeSvg', () => {
    for (const name of ['href', 'xlink:href', ' HREF ', 'hr&#101;f', '&#x68;ref', '&#104ref'])
      for (const tag of ['animate', 'set'])
        expect(() =>
          exportSvg(nodes, [], {
            nodeSvg: () =>
              `<a href="#a"><${tag} attributeName="${name}" to="java&#115;cript:alert(1)"/></a>`,
          }),
        ).toThrow(/unsafe/)
    // Another animation, and an escaped text, are safe.
    const safe = '<rect><animate attributeName="x" to="5"/></rect><text>&#60;b&#62;</text>'
    expect(exportSvg(nodes, [], { nodeSvg: () => safe })).toContain(safe)
  })

  it('writes no script, no event attribute and no foreignObject for hostile labels', () => {
    const hostile = [
      '<script>alert(1)</script>',
      '" onload="x',
      "' onclick='x",
      '<foreignObject><div onclick="x"/></foreignObject>',
      ']]><script>x</script>',
      '&amp;<',
    ]
    const doc = parseSvg(
      exportSvg(
        hostile.map((label, index) => ({
          id: `" onmouseover="x${index}`,
          type: label,
          position: { x: index * 120, y: 0 },
          data: { label },
        })),
        [
          {
            id: '<script>',
            source: '" onmouseover="x0',
            target: '" onmouseover="x1',
            data: { label: '<script>x</script>' },
          },
        ],
      ),
    )
    expectSafe(doc)
    const labels = [...doc.querySelectorAll('[data-node-id] text')].map(text => text.textContent)
    expect(labels).toEqual(hostile)
  })

  it('keeps any label as text (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ unit: 'binary' }), { minLength: 1, maxLength: 5 }),
        labels => {
          const doc = parseSvg(
            exportSvg(
              labels.map((label, index) => ({
                id: `n${index}`,
                position: { x: index * 200, y: 0 },
                data: { label },
              })),
              [],
            ),
          )
          expectSafe(doc)
          expect(doc.querySelectorAll('[data-node-id]')).toHaveLength(labels.length)
        },
      ),
    )
  })

  it('writes an empty SVG for an empty flow', () => {
    const doc = parseSvg(exportSvg([], []))
    expect(doc.documentElement.getAttribute('viewBox')).toBe('0 0 0 0')
  })
})
