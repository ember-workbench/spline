// WI-21: the multiplayer demo in its fallback mode, two panes on the in-page Dovetail server.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render } from '@ember/test-helpers'
import { ember } from '@harnessed-ts/ember'
import { DemoHarness, watch } from '@spline-ts/test-support'
import DovetailDemo from 'test-app/demos/dovetail/demo'
import { Multiplayer } from 'test-app/demos/dovetail/model'
import DemoStage from 'test-app/stories/demos/stage'
import { auditLightAndDark } from './audit.ts'

module('Demos | Dovetail multiplayer', function (hooks) {
  setupRenderingTest(hooks)

  test('with no sync server, two panes share one flow on the in-page server', async function () {
    await render(
      <template>
        <DemoStage><DovetailDemo @syncUrl={{null}} /></DemoStage>
      </template>,
    )
    const demo = new DemoHarness(ember())
    await demo.state.should.equal('ready')
    await demo.mode.should.equal('in-page')
    await demo.modeText.should.equal('In-page server')
    await demo.paneNames.should.deep.equal(['ana', 'ben'])
    const ana = await demo.paneFlow('ana')
    const ben = await demo.paneFlow('ben')
    await ana.state.should.equal('ready')
    await ben.state.should.equal('ready')
    await ben.nodeIds.should.deep.equal(['plan', 'code', 'docs', 'review', 'ship'])
    await auditLightAndDark()
  })

  test('a move in the pane of Ana shows in the pane of Ben', async function () {
    await render(
      <template>
        <DemoStage><DovetailDemo @syncUrl={{null}} /></DemoStage>
      </template>,
    )
    const demo = new DemoHarness(ember())
    const ana = await demo.paneFlow('ana')
    const ben = await demo.paneFlow('ben')
    await ben.state.should.equal('ready')
    const before = await (await ana.nodeWithId('ship')).position()
    await (await ana.nodeWithId('ship')).dragBy(0, 80)
    const after = await (await ana.nodeWithId('ship')).position()
    await (await ben.nodeWithId('ship')).position.should.deep.equal(after)
    await (await ben.nodeWithId('ship')).position.should.not.deep.equal(before)
    await auditLightAndDark()
  })

  test('a new edge and a selection in one pane show in the other pane', async function () {
    await render(
      <template>
        <DemoStage><DovetailDemo @syncUrl={{null}} /></DemoStage>
      </template>,
    )
    const demo = new DemoHarness(ember())
    const ana = await demo.paneFlow('ana')
    const ben = await demo.paneFlow('ben')
    await ben.nodeCount.should.equal(5)
    const plan = await ben.nodeWithId('plan')
    const ship = await ben.nodeWithId('ship')
    await (await plan.handleOf('source')).dragTo(await ship.handleOf('target'))
    await ben.edgeIds.should.have.length(6)
    await ana.edgeIds.should.have.length(6)
    await (await ana.nodeWithId('review')).click()
    await (await ben.nodeWithId('review')).text.should.contain('Ana')
    await auditLightAndDark()
  })

  test('with a sync server that does not answer, the demo uses the in-page server', async function () {
    await render(
      <template>
        <DemoStage><DovetailDemo @syncUrl="ws://127.0.0.1:9/ws" @timeout={{300}} /></DemoStage>
      </template>,
    )
    const demo = new DemoHarness(ember())
    await demo.mode.should.equal('in-page')
    await (await demo.paneFlow('ben')).nodeCount.should.equal(5)
    await auditLightAndDark()
  })

  test('a demo that goes away while it connects stops its two clients', async function () {
    const running = new Set<unknown>()
    const { setInterval: start, clearInterval: stop } = window
    window.setInterval = ((...args: Parameters<typeof start>) => {
      const id = start(...args)
      running.add(id)
      return id
    }) as typeof start
    window.clearInterval = (id => {
      running.delete(id)
      stop(id)
    }) as typeof stop
    try {
      const demo = new Multiplayer({ syncUrl: null })
      void demo.start()
      await new Promise(resolve => setTimeout(resolve))
      await watch(ember(), () => running.size > 0).value.should.equal(true)
      await demo.destroy()
      await watch(ember(), () => running.size).value.should.equal(0)
    } finally {
      window.setInterval = start
      window.clearInterval = stop
    }
  })
})
