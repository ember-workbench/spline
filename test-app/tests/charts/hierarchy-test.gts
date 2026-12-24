// FR-11 of the plan (WI-15): the treemap and the sunburst of hierarchical data.
import { module, test } from 'qunit'
import { setupRenderingTest } from 'ember-qunit'
import { render, settled } from '@ember/test-helpers'
import { tracked } from '@glimmer/tracking'
import { ember } from '@harnessed-ts/ember'
import { Sunburst, Treemap } from '@spline-ts/charts'
import { SunburstHarness, TreemapHarness } from '@spline-ts/test-support'
import Surface from './surface.gts'
import { auditLightAndDark } from './audit.ts'

const DATA = {
  name: 'All',
  children: [
    {
      name: 'Fruit',
      children: [
        { name: 'Apples', value: 40 },
        { name: 'Pears', value: 20 },
      ],
    },
    { name: 'Bread', value: 30 },
    { name: 'Milk', value: 10 },
  ],
}

module('Charts | Treemap and Sunburst', function (hooks) {
  setupRenderingTest(hooks)

  test('Treemap: a cell for each leaf, with an area in proportion to its value', async function () {
    await render(
      <template>
        <Surface>
          <h2>Sales</h2>
          <Treemap
            @data={{DATA}}
            @label="Sales by group"
            @width={{400}}
            @height={{300}}
            @padding={{0}}
          />
        </Surface>
      </template>,
    )
    const treemap = new TreemapHarness(ember())
    await treemap.role.should.equal('img')
    await treemap.label.should.equal('Sales by group')
    await treemap.cellNames.should.deep.equal([
      'Fruit / Apples: 40',
      'Fruit / Pears: 20',
      'Bread: 30',
      'Milk: 10',
    ])
    // 400 x 300 = 120,000: 40% of it, 20%, 30% and 10%.
    await treemap.cellAreas.should.deep.equal([48000, 24000, 36000, 12000])
    await treemap.tabStops.should.equal(1)
    await treemap.press('ArrowDown')
    await treemap.activeName.should.equal('Fruit / Pears: 20')
    await auditLightAndDark()
  })

  test('Sunburst: an arc for each node, with its path and its value', async function () {
    await render(
      <template>
        <Surface>
          <h2>Sales</h2>
          <Sunburst @data={{DATA}} @label="Sales by group" />
        </Surface>
      </template>,
    )
    const sunburst = new SunburstHarness(ember())
    await sunburst.role.should.equal('img')
    await sunburst.arcNames.should.deep.equal([
      'Fruit: 60',
      'Bread: 30',
      'Milk: 10',
      'Fruit / Apples: 40',
      'Fruit / Pears: 20',
    ])
    await sunburst.tabStops.should.equal(1)
    await sunburst.press('End')
    await sunburst.activeName.should.equal('Fruit / Pears: 20')
    await auditLightAndDark()
  })

  test('Treemap: fewer cells keep one tab stop, and a leaf at the root has its name', async function () {
    class State {
      @tracked data: {
        name: string
        value?: number
        children?: { name: string; value: number }[]
      } = {
        name: 'All',
        children: [
          { name: 'Bread', value: 30 },
          { name: 'Milk', value: 10 },
        ],
      }
    }
    const state = new State()
    await render(
      <template>
        <Surface>
          <h2>Sales</h2>
          <Treemap @data={{state.data}} @label="Sales by group" />
        </Surface>
      </template>,
    )
    const treemap = new TreemapHarness(ember())
    await treemap.press('End')
    await treemap.activeName.should.equal('Milk: 10')
    state.data = { name: 'Everything', value: 5 }
    await settled()
    await treemap.tabStops.should.equal(1)
    await treemap.activeName.should.equal('Everything: 5')
    await auditLightAndDark()
  })
})
