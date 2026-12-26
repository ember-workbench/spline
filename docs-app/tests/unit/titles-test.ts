import { module, test } from 'qunit'
import { title } from 'docs-app/titles'

module('Unit | title', function () {
  test('names read in sentence case', function (assert) {
    assert.strictEqual(title('getting-started'), 'Getting started')
    assert.strictEqual(title('store-feed.md'), 'Store feed')
    assert.strictEqual(title('auth-hooks.md'), 'Auth hooks')
  })

  test('some names keep their own spelling', function (assert) {
    assert.strictEqual(title('crdt-engines.md'), 'CRDT engines')
    assert.strictEqual(title('co-edit.md'), 'Co-Edit')
    assert.strictEqual(title('node-server.md'), 'Node server')
  })

  test('the Benchdog names are gone', function (assert) {
    assert.strictEqual(title('next.md'), 'Next')
    assert.strictEqual(title('openfeature'), 'Openfeature')
  })

  test('acronyms and component names keep their spelling', function (assert) {
    assert.strictEqual(title('layout-and-io'), 'Layout and I/O')
    assert.strictEqual(title('undo-and-delete.md'), 'Undo and delete')
    assert.strictEqual(title('and-more'), 'And more')
    assert.strictEqual(title('webgl.md'), 'WebGL')
    assert.strictEqual(title('node-resizer.md'), 'NodeResizer')
    assert.strictEqual(title('minimap.md'), 'MiniMap')
  })

  test("a section's index page is its overview", function (assert) {
    assert.strictEqual(title('index.md'), 'Overview')
  })
})
