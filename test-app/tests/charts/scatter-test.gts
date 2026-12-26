// FR-12 of the plan (WI-16): a scatter of 200,000 points on the WebGL layer, with pan, zoom and
// a tooltip of the nearest point in the next frame.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, settled } from '@ember/test-helpers'
import { tracked } from '@glimmer/tracking'
import { ember } from '@harnessed-ts/ember'
import { Scatter } from '@spline-ts/charts'
import { isWebGL2Supported } from '@spline-ts/webgl'
import { ScatterHarness } from '@spline-ts/test-support'
import Surface from './surface.gts'
import { auditLightAndDark } from './audit.ts'

/** A small seeded random generator, so each run uses the same points. */
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

/** The known point: the first one. No other point is within 30 units of it. */
const KNOWN = { x: 123.4, y: 567.8 }

/** `count` points in [0, 1000] x [0, 1000]; the first one is KNOWN. */
function cloud(count: number) {
  const rand = random(3)
  const x = new Float32Array(count)
  const y = new Float32Array(count)
  x[0] = KNOWN.x
  y[0] = KNOWN.y
  for (let i = 1; i < count;) {
    const px = rand() * 1000
    const py = rand() * 1000
    if (Math.hypot(px - KNOWN.x, py - KNOWN.y) < 30) continue
    x[i] = px
    y[i] = py
    i++
  }
  return { x, y }
}

const DOMAIN: [number, number] = [0, 1000]
const RENDERER = isWebGL2Supported() ? 'webgl2' : 'canvas2d'

module('Charts | Scatter', function (hooks) {
  setupRenderingTest(hooks)

  test('FR-12: a scatter of 200,000 points shows the nearest point in the tooltip in the next frame', async function () {
    const { x, y } = cloud(200_000)
    await render(
      <template>
        <Surface>
          <h2>Latency</h2>
          <div style="width: 600px">
            <Scatter @x={{x}} @y={{y}} @label="Latency" @xDomain={{DOMAIN}} @yDomain={{DOMAIN}} />
          </div>
        </Surface>
      </template>,
    )
    const scatter = new ScatterHarness(ember())
    await scatter.role.should.equal('img')
    await scatter.label.should.equal('Latency: 200,000 points')
    await scatter.state.should.equal('ready')
    await scatter.renderer.should.equal(RENDERER)
    await scatter.pointCount.should.equal(200_000)
    await scatter.tooltipAt(KNOWN.x, KNOWN.y).should.equal('x: 123.4, y: 567.8')
    await scatter.leave()
    await scatter.tooltipText.should.equal(null)
    await auditLightAndDark()
  })

  test('drag pans, the wheel zooms around the pointer, and two fingers pinch', async function () {
    const { x, y } = cloud(10_000)
    await render(
      <template>
        <Surface>
          <h2>Latency</h2>
          <div style="width: 600px">
            <Scatter
              @x={{x}}
              @y={{y}}
              @label="Latency"
              @xDomain={{DOMAIN}}
              @yDomain={{DOMAIN}}
              @height={{320}}
            />
          </div>
        </Surface>
      </template>,
    )
    const scatter = new ScatterHarness(ember())
    await scatter.state.should.equal('ready')
    await scatter.viewport.should.deep.equal({ x: 0, y: 0, zoom: 1 })
    await scatter.xDomain.should.deep.equal([0, 1000])
    // The plot is 600 - 56 - 16 = 528 by 320 - 8 - 28 = 284 pixels.
    await scatter.middle.should.deep.equal({ x: 264, y: 142 })

    await scatter.drag({ x: 264, y: 142 }, 132, 0)
    await scatter.viewport.should.deep.equal({ x: 132, y: 0, zoom: 1 })
    await scatter.xDomain.should.deep.equal([-250, 750])
    await scatter.drag({ x: 264, y: 142 }, -132, 0)

    // A wheel of -500 zooms by e: the value under the pointer stays.
    await scatter.wheel({ x: 264, y: 142 }, -500)
    await scatter.zoom.should.equal(2.718)
    await scatter.wheel({ x: 264, y: 142 }, 500)
    await scatter.viewport.should.deep.equal({ x: 0, y: 0, zoom: 1 })

    // Two fingers from 100 to 200 pixels apart, around the middle: zoom 2 on the middle.
    await scatter.pinch({ x: 264, y: 142 }, 100, 200)
    await scatter.viewport.should.deep.equal({ x: -264, y: -142, zoom: 2 })
    await scatter.xDomain.should.deep.equal([250, 750])
    await auditLightAndDark()
  })

  test('draws the points on the canvas in their color', async function () {
    const x = new Float32Array([500])
    const y = new Float32Array([500])
    await render(
      <template>
        <Surface>
          <h2>One point</h2>
          <div style="width: 600px">
            <Scatter
              @x={{x}}
              @y={{y}}
              @label="One point"
              @xDomain={{DOMAIN}}
              @yDomain={{DOMAIN}}
              @color="rgb(255, 0, 0)"
              @pointSize={{12}}
            />
          </div>
        </Surface>
      </template>,
    )
    const scatter = new ScatterHarness(ember())
    await scatter.state.should.equal('ready')
    await scatter.pixel({ x: 264, y: 142 }).should.deep.equal([255, 0, 0, 255])
    await scatter.pixel({ x: 100, y: 50 }).should.deep.equal([0, 0, 0, 0])
    await auditLightAndDark()
  })

  test('a new domain or a new color draws the points again', async function () {
    class State {
      @tracked domain: [number, number] = DOMAIN
      @tracked color = 'rgb(255, 0, 0)'
    }
    const state = new State()
    const x = new Float32Array([500])
    const y = new Float32Array([500])
    await render(
      <template>
        <Surface>
          <h2>One point</h2>
          <div style="width: 600px">
            <Scatter
              @x={{x}}
              @y={{y}}
              @label="One point"
              @xDomain={{state.domain}}
              @yDomain={{DOMAIN}}
              @color={{state.color}}
              @pointSize={{12}}
            />
          </div>
        </Surface>
      </template>,
    )
    const scatter = new ScatterHarness(ember())
    await scatter.state.should.equal('ready')
    await scatter.pixel({ x: 264, y: 142 }).should.deep.equal([255, 0, 0, 255])

    // 500 is at 1/4 of the new domain: 132 of 528 pixels.
    state.domain = [0, 2000]
    await settled()
    await scatter.xDomain.should.deep.equal([0, 2000])
    await scatter.pixel({ x: 264, y: 142 }).should.deep.equal([0, 0, 0, 0])
    await scatter.pixel({ x: 132, y: 142 }).should.deep.equal([255, 0, 0, 255])

    state.color = 'rgb(0, 0, 255)'
    await settled()
    await scatter.pixel({ x: 132, y: 142 }).should.deep.equal([0, 0, 255, 255])
    await auditLightAndDark()
  })

  test('fewer points take away the tooltip of a point that is gone', async function () {
    class State {
      @tracked values = new Float32Array([200, 800])
    }
    const state = new State()
    const format = (value: number) => value.toFixed(0)
    await render(
      <template>
        <Surface>
          <h2>Two points</h2>
          <div style="width: 600px">
            <Scatter
              @x={{state.values}}
              @y={{state.values}}
              @label="Two points"
              @xDomain={{DOMAIN}}
              @yDomain={{DOMAIN}}
              @format={{format}}
            />
          </div>
        </Surface>
      </template>,
    )
    const scatter = new ScatterHarness(ember())
    await scatter.state.should.equal('ready')
    await scatter.tooltipAt(800, 800).should.equal('x: 800, y: 800')
    state.values = new Float32Array([200])
    await settled()
    await scatter.tooltipText.should.equal(null)
    await scatter.label.should.equal('Two points: 1 points')
    await auditLightAndDark()
  })

  test('the tooltip follows the pointer: no point near it and a drag both hide it', async function () {
    const x = new Float32Array([200, 800])
    const y = new Float32Array([200, 800])
    await render(
      <template>
        <Surface>
          <h2>Two points</h2>
          <div style="width: 600px">
            <Scatter
              @x={{x}}
              @y={{y}}
              @label="Two points"
              @xDomain={{DOMAIN}}
              @yDomain={{DOMAIN}}
            />
          </div>
        </Surface>
      </template>,
    )
    const scatter = new ScatterHarness(ember())
    await scatter.state.should.equal('ready')
    await scatter.hoverValue(200, 200)
    await scatter.tooltipText.should.equal('x: 200, y: 200')
    await scatter.hoverValue(800, 800)
    await scatter.tooltipText.should.equal('x: 800, y: 800')
    // No point within 24 pixels.
    await scatter.hoverValue(500, 500)
    await scatter.tooltipText.should.equal(null)
    await scatter.hoverValue(200, 200)
    await scatter.drag({ x: 264, y: 142 }, 10, 0)
    await scatter.tooltipText.should.equal(null)
    // After the pan, the point is 10 pixels to the right.
    await scatter.tooltipAt(200, 200).should.equal('x: 200, y: 200')
    await auditLightAndDark()
  })
})
