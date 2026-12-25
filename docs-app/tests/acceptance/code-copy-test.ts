import { module, test } from 'qunit'
import { setupApplicationTest } from 'docs-app/tests/helpers'
import { visit } from '@ember/test-helpers'
import { role } from '@harnessed-ts/core'
import { ember } from '@harnessed-ts/ember'
import { SplineHarness } from '@spline-ts/test-support'

/** Kolay loads the prose of a page after the route. */
const PAGE_TIMEOUT = 15000

module('Acceptance | code copy', function (hooks) {
  setupApplicationTest(hooks)

  test('a code block of a page has a copy button, and a click copies the code', async function () {
    const copied: string[] = []
    // An own property hides the prototype's getter; the delete below shows it again.
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) },
    })
    try {
      await visit('/getting-started/installation.md')
      const copy = SplineHarness.at(ember(), role('button', { name: /^Cop/ })).first()
      await copy.self.waitFor('visible', { timeout: PAGE_TIMEOUT })
      await copy.text.should.equal('Copy')
      await copy.self.click()
      await copy.text.should.equal('Copied')
      // The stub is plain data, with no harness to read it.
      if (copied[0] !== 'pnpm add @spline-ts/core @spline-ts/ember') {
        throw new Error(`The copy button copied ${JSON.stringify(copied)}`)
      }
    } finally {
      delete (navigator as { clipboard?: unknown }).clipboard
    }
  })
})
