// @vitest-environment jsdom
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Position } from '@spline-ts/core'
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
    expect(step.querySelector('[data-edge-id="a-b"] path')?.getAttribute('d')).toBe('M50 40L50 200')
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
    const names = ['href', 'xlink:href', ' HREF ', 'hr&#101;f', '&#x68;ref', '&#104ref']
    for (const name of [...names, 'é:href', 'xlink&colon;href'])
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

  /** Exports the first node with this SVG. */
  const draw = (fragment: string) => exportSvg(nodes, [], { nodeSvg: () => fragment })

  // XML permits each of these in a name.
  const prefixes = ['a', 'a.b-c', 'é', 'aéb', '中', '\u{1F600}', 'a·b', 'a\u1680b', '\ufeffa']

  it.each(prefixes)('refuses each unsafe element with the prefix %j', prefix => {
    const names = ['script', 'foreignObject', 'iframe', 'embed', 'object', 'handler', 'listener']
    for (const name of [...names, 'SCRIPT']) {
      expect(() => draw(`<${prefix}:${name} xmlns:${prefix}="urn:x"/>`)).toThrow(/unsafe/)
      expect(() => draw(`<g></${prefix}:${name}>`)).toThrow(/unsafe/)
    }
    const safe = `<${prefix}:rect/><g ${prefix}:object="1" script="2"/>`
    expect(draw(safe)).toContain(safe)
  })

  it.each(prefixes)('refuses an animation of a link with the prefix %j', prefix => {
    const references = [...prefix].map(char => `&#${char.codePointAt(0)};`).join('')
    for (const name of [`${prefix}:href`, `${references}:href`, `${references}&#58;hr&#x65;f`])
      for (const value of [`"${name}"`, `'${name}'`, `"\n${name} "`, name])
        for (const equals of ['=', ' = ', '\n=\t'])
          expect(() => draw(`<set attributeName${equals}${value} to="#a"/>`)).toThrow(/unsafe/)
  })

  it('refuses an animation of a link with white space before the name', () => {
    const spaces = [' ', '\t\n', '&Tab;&#32;', '&NewLine; ', '&#9;&#x20;', '&#32;&Tab; &#10;']
    for (const space of spaces)
      for (const value of [`"${space}href"`, `'${space}xlink&colon;href'`, `${space}href`])
        expect(() => draw(`<set attributeName=${value} to="#a"/>`)).toThrow(/unsafe/)
    for (const name of ['x', 'transform', 'hrefs', '&#104;eight'])
      expect(draw(`<set attributeName="${name}" to="1"/>`)).toContain(name)
    // The name of a different attribute is not in the value.
    expect(draw(`<g attributeName="x" data-a='href'/>`)).toContain('data-a')
  })

  it('refuses each form of a script URL in an attribute', () => {
    const urls = [
      'javascript:x',
      ' VBScript:x',
      '&#106;avascript:x',
      'java&#x73;cript&#58;x',
      'javascript&colon;x',
      'java&#10;script:x',
      'java&Tab;scr&NewLine;ipt:x',
      '&#13;j\tavascript:x',
      '#a;java&#115;cript:x',
    ]
    for (const url of urls)
      for (const value of [`"${url}"`, `'${url}'`])
        for (const equals of ['=', ' = ', '\n=\t'])
          expect(() => draw(`<a action${equals}${value}/>`)).toThrow(/unsafe/)
    expect(() => draw('<a action=java&#115;cript:x />')).toThrow(/unsafe/)
    // A text is not a URL, and neither is a different scheme.
    const safe =
      '<a action="java&#115;cripts:x"/><text>It is Java&#115;cript: a &quot;b&quot;</text>'
    expect(draw(safe)).toContain(safe)
  })

  it('permits only a link to a place in the document', () => {
    for (const href of ['"#a"', "'#a'", '" #a"', "'\t#a'"])
      expect(draw(`<use href=${href}/>`)).toContain(href)
    for (const href of ['"a.svg#a"', '"\ufeff#a"', '"\u1680#a"', '"\u00a0#a"', '"&#35;a"', '#a'])
      expect(() => draw(`<use href=${href}/>`)).toThrow(/unsafe/)
  })

  it('reads a long text from nodeSvg in a short time', () => {
    const long = 40_000
    const texts = [
      `attributeName=${' '.repeat(long)}`,
      `attributeName${' '.repeat(long)}`,
      `attributeName="${' '.repeat(long)}`,
      `attributeName=${'\u1680'.repeat(long)}`,
      'attributeName='.repeat(long),
      'attributeName="'.repeat(long),
      `<${' '.repeat(long)}`,
      `<${'\u1680'.repeat(long)}`,
      `<${'/ '.repeat(long)}`,
      `<${'a:'.repeat(long)}`,
      `href${' '.repeat(long)}`,
      `href="${' '.repeat(long)}#`,
      `/on${'a'.repeat(long)}`,
      `javascript${' '.repeat(long)}`,
      '&#1'.repeat(long),
      '='.repeat(long),
      `=${' '.repeat(long)}`,
      '="'.repeat(long),
      `=${'a'.repeat(long)}`,
    ]
    for (const text of texts) {
      const start = performance.now()
      try {
        draw(text)
      } catch {
        // Only the time counts here.
      }
      expect(performance.now() - start, text.slice(0, 20)).toBeLessThan(500)
    }
  }, 120_000)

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

  it('writes the whole SVG of a flow with each kind of node and edge', () => {
    const size = { width: 100, height: 40 }
    const flow: ImportedNode[] = [
      { id: 'c', parentId: 'p', position: { x: 10.123, y: 20.456 }, data: { label: 'two\nlines' } },
      { id: 'p', position: { x: 100, y: 15 }, width: 200, height: 120, data: { label: 'Parent' } },
      {
        id: 's',
        type: 'x"y',
        position: { x: -30, y: 300 },
        ...size,
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        data: { label: 7 as never },
      },
      { id: 'hidden', position: { x: -999, y: -999 }, ...size, hidden: true, data: {} },
    ]
    const links: ImportedEdge[] = [
      { id: 'c-s', source: 'c', target: 's' },
      { id: 's-c', source: 's', target: 'c', data: { label: 'back' } },
      { id: 'gone', source: 's', target: 'nowhere' },
      { id: 'none', source: 'nowhere', target: 's' },
      { id: 'off', source: 'c', target: 's', hidden: true },
      { id: 'to-hidden', source: 'c', target: 'hidden' },
    ]
    expect(
      exportSvg(flow, links, { padding: 5, title: 'A & B', background: '#fff', direction: 'RL' })
        .replaceAll('><', '>\n<')
        .split('\n'),
    ).toMatchInlineSnapshot(`
      [
        "<svg xmlns="http://www.w3.org/2000/svg" width="340" height="335" viewBox="-35 10 340 335" font-family="system-ui, sans-serif" font-size="14">",
        "<title>A &amp; B</title>",
        "<defs>",
        "<marker id="spline-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">",
        "<path d="M0,0 L10,5 L0,10 z" fill="#64748b"/>",
        "</marker>",
        "</defs>",
        "<rect x="-35" y="10" width="340" height="335" fill="#fff"/>",
        "<g data-node-id="p" transform="translate(100,15)">",
        "<rect width="200" height="120" rx="8" fill="#f8fafc" fill-opacity="0.6" stroke="#94a3b8" stroke-dasharray="4 3"/>",
        "<text x="10" y="18" fill="#334155">",
        "<tspan x="10" dy="0em">Parent</tspan>",
        "</text>",
        "</g>",
        "<g data-edge-id="c-s">",
        "<path d="M110.123,55.456 C40.06150000000001,55.456 -103.98347577331035,320 -30,320" fill="none" stroke="#64748b" stroke-width="1.5" marker-end="url(#spline-arrow)"/>",
        "</g>",
        "<g data-edge-id="s-c">",
        "<path d="M70,320 C165.0615,320 346.3011856823407,55.456 260.123,55.456" fill="none" stroke="#64748b" stroke-width="1.5" marker-end="url(#spline-arrow)"/>",
        "<text x="233.03" y="187.73" text-anchor="middle" dominant-baseline="central" fill="#0f172a" stroke="#ffffff" stroke-width="4" paint-order="stroke">",
        "<tspan x="233.03" dy="0em">back</tspan>",
        "</text>",
        "</g>",
        "<g data-node-id="c" transform="translate(110.12,35.46)">",
        "<rect width="150" height="40" rx="6" fill="#ffffff" stroke="#1e293b"/>",
        "<text x="75" y="20" text-anchor="middle" dominant-baseline="central" fill="#0f172a">",
        "<tspan x="75" dy="-0.6em">two</tspan>",
        "<tspan x="75" dy="1.2em">lines</tspan>",
        "</text>",
        "</g>",
        "<g data-node-id="s" data-node-type="x&quot;y" transform="translate(-30,300)">",
        "<rect width="100" height="40" rx="6" fill="#ffffff" stroke="#1e293b"/>",
        "<text x="50" y="20" text-anchor="middle" dominant-baseline="central" fill="#0f172a">",
        "<tspan x="50" dy="0em">",
        "</tspan>",
        "</text>",
        "</g>",
        "</svg>",
      ]
    `)
  })

  it('uses the default sides of each direction', () => {
    const flow = [
      { id: 'a', position: { x: 0, y: 0 }, width: 10, height: 20, data: {} },
      { id: 'b', position: { x: 100, y: 100 }, width: 10, height: 20, data: {} },
    ]
    const pathOf = (direction: 'TB' | 'BT' | 'LR' | 'RL') =>
      /<path d="(M [^"]*)"/.exec(
        exportSvg(flow, [{ id: 'e', source: 'a', target: 'b' }], {
          direction,
          edgePath: 'straight',
        }),
      )?.[1]
    expect(pathOf('TB')).toBe('M 5,20L 105,100')
    expect(pathOf('BT')).toBe('M 5,0L 105,120')
    expect(pathOf('LR')).toBe('M 10,10L 100,110')
    expect(pathOf('RL')).toBe('M 0,10L 110,110')
  })

  it('writes no background for an empty flow, and 0 for a number that is not finite', () => {
    expect(exportSvg([], [], { background: 'red', padding: 9 })).not.toContain('red')
    const node = { id: 'a', position: { x: NaN, y: 0 }, width: 10, height: 10, data: {} }
    expect(exportSvg([node], [])).toContain('transform="translate(0,0)"')
  })
})
