// FR-14 and WI-19 of the plan: the statechart viewer of @spline-ts/ember/switchyard shows a
// Switchyard machine, its active states, and a flash on the edge of each transition it takes.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, settled } from '@ember/test-helpers'
import { tracked } from '@glimmer/tracking'
import { testId } from '@harnessed-ts/core'
import { ember } from '@harnessed-ts/ember'
import { createInterpreter, manualClock, type MachineConfig } from '@switchyard-ts/core'
import { StatechartViewer } from '@spline-ts/ember/switchyard'
import { StatechartHarness } from '@spline-ts/test-support'
import { MediaPlayer } from 'test-app/demos/switchyard/player'
import { a11yAuditChecked } from '../helpers/a11y-audit-checked'

/** A media player on a manual clock: the test moves the time. */
function testPlayer() {
  const clock = manualClock()
  class TestPlayer extends MediaPlayer {
    static override clock = clock
  }
  return { player: new TestPlayer(), clock }
}

const LOAD = 'idle->loading:load'
const FETCHED = 'loading.fetching->loading.buffering:after 700ms'

module('Ember | Switchyard statechart viewer', function (hooks) {
  setupRenderingTest(hooks)

  test('FR-14: the node loading and its parents show as active, and a taken transition flashes its edge', async function () {
    const { player, clock } = testPlayer()
    player.load()
    await render(
      <template>
        <div style="width: 900px; height: 500px">
          <StatechartViewer @machine={{player}} @flashDuration={{60000}} />
        </div>
      </template>,
    )
    const chart = new StatechartHarness(ember())
    await chart.state.should.equal('ready')
    await chart.flow.state.should.equal('ready')
    await chart.activeStateIds.should.deep.equal(['loading', 'loading.fetching'])
    await chart.stateLabel('loading').should.equal('loading, compound state, active')
    await chart.stateLabel('idle').should.equal('idle, state')
    await chart.liveText.should.equal('Active: loading.fetching')
    await chart.flashedEdgeIds.should.deep.equal([])

    clock.advance(700)
    await settled()
    await chart.activeStateIds.should.deep.equal(['loading', 'loading.buffering'])
    await chart.flashedEdgeIds.should.deep.equal([FETCHED])

    clock.advance(700)
    player.play()
    await settled()
    await chart.activeStateIds.should.deep.equal([
      'ready',
      'ready.playback',
      'ready.playback.playing',
      'ready.sound',
      'ready.sound.loud',
    ])
    await chart.flashedEdgeIds.should.include('ready.playback.paused->ready.playback.playing:play')
    await a11yAuditChecked()
  })

  test('FR-14: states are nodes, compound states are groups around their children, and transitions are labelled edges', async function () {
    const { player } = testPlayer()
    await render(
      <template>
        <div style="width: 900px; height: 500px">
          <StatechartViewer @machine={{player}} />
        </div>
      </template>,
    )
    const chart = new StatechartHarness(ember())
    await chart.flow.state.should.equal('ready')
    for (const id of [
      '(root)#initial',
      'idle',
      'loading',
      'loading#initial',
      'loading.fetching',
      'ready',
      'ready.playback',
      'ready.sound.muted',
      'ejected',
    ])
      await chart.flow.nodeIds().should.include(id)
    for (const id of [LOAD, FETCHED, 'ready.playback.playing->ready.playback.playing:next'])
      await chart.flow.edgeIds().should.include(id)
    await chart.stateLabel('ready').should.equal('ready, parallel state')
    await chart.stateLabel('ready.playback').should.equal('playback, region')
    await chart.stateLabel('ejected').should.equal('ejected, final state')
    await chart
      .edgeLabel('ready.playback.playing->ready.playback.playing:next')
      .should.equal('next [hasNext]')
    // ELK sizes each compound state (`sizes`): it holds its children.
    await chart.contains('loading', 'loading.fetching').should.equal(true)
    await chart.contains('loading', 'loading.buffering').should.equal(true)
    await chart.contains('ready', 'ready.sound.muted').should.equal(true)
    await chart.contains('ready.playback', 'ready.playback.paused').should.equal(true)
    await chart.contains('idle', 'loading.fetching').should.equal(false)
    await a11yAuditChecked()
  })

  test('the viewer is read-only by default: a drag of the pane pans, a drag of a state does not move it, and a click selects a state', async function () {
    const { player } = testPlayer()
    await render(
      <template>
        <div style="width: 900px; height: 500px">
          <StatechartViewer @machine={{player}} />
        </div>
      </template>,
    )
    const chart = new StatechartHarness(ember())
    await chart.flow.state.should.equal('ready')
    const idle = await chart.flow.nodeWithId('idle')
    const before = await idle.position()
    await idle.dragBy(60, 40)
    await idle.position.should.deep.equal(before)
    const x = await chart.flow.viewportX()
    await chart.flow.panBy(60, 40)
    await chart.flow.viewportX().should.be.above(x + 10)
    await idle.click()
    await chart.flow.selectedNodeIds.should.deep.equal(['idle'])
    await a11yAuditChecked()
  })

  test('a plain config with an interpreter, and a snapshot with no machine to follow', async function () {
    const config: MachineConfig = {
      initial: 'a',
      states: { a: { on: { go: { target: 'b' } } }, b: { on: { back: { target: 'a' } } } },
    }
    const interpreter = createInterpreter(config).start()
    class Shown {
      @tracked configuration: string[] = ['b']
    }
    const shown = new Shown()
    await render(
      <template>
        <div style="width: 600px; height: 300px">
          <StatechartViewer
            @machine={{config}}
            @actor={{interpreter}}
            @flashDuration={{60000}}
            data-test-live
          />
          <StatechartViewer @machine={{config}} @snapshot={{shown}} data-test-snapshot />
        </div>
      </template>,
    )
    const live = StatechartHarness.at(ember(), testId('live'))
    const fixed = StatechartHarness.at(ember(), testId('snapshot'))
    await live.flow.state.should.equal('ready')
    await fixed.flow.state.should.equal('ready')
    await live.activeStateIds.should.deep.equal(['a'])
    await fixed.activeStateIds.should.deep.equal(['b'])
    interpreter.send({ type: 'go' })
    await settled()
    await live.activeStateIds.should.deep.equal(['b'])
    await live.flashedEdgeIds.should.deep.equal(['a->b:go'])
    shown.configuration = ['a']
    await settled()
    await fixed.activeStateIds.should.deep.equal(['a'])
    await fixed.flashedEdgeIds.should.deep.equal([])
    await a11yAuditChecked()
  })
})
