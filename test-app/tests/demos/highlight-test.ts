import { module, test } from 'qunit'
import { highlightCode } from 'test-app/demos/highlight'

module('Unit | demos | highlightCode', function () {
  test('marks the keywords, strings, comments, numbers and tags', function (assert) {
    const html = highlightCode(
      "import { Flow } from '@spline-ts/ember'\n// A note\nconst x = 42\n<template><Flow /></template>",
    )
    assert.strictEqual(
      html,
      '<span class="tok-key">import</span> { Flow } <span class="tok-key">from</span> ' +
        '<span class="tok-str">&#39;@spline-ts/ember&#39;</span>\n' +
        '<span class="tok-com">// A note</span>\n' +
        '<span class="tok-key">const</span> x = <span class="tok-num">42</span>\n' +
        '&lt;<span class="tok-tag">template</span>&gt;&lt;<span class="tok-tag">Flow</span> /&gt;' +
        '&lt;/<span class="tok-tag">template</span>&gt;',
    )
  })

  test('escapes the HTML in a string and in a comment', function (assert) {
    assert.strictEqual(
      highlightCode('"<b>&" /* <i> */'),
      '<span class="tok-str">&quot;&lt;b&gt;&amp;&quot;</span> ' +
        '<span class="tok-com">/* &lt;i&gt; */</span>',
    )
  })

  test('does not mark a keyword inside a word', function (assert) {
    assert.strictEqual(highlightCode('imports classes'), 'imports classes')
  })
})
