// The syntax colours of the Code tab. The demo page has no Shiki (a new dependency of test-app),
// so a small tokenizer marks the TypeScript and Glimmer source. demos.css gives each class a
// colour of the GitHub high-contrast pair (BRAND.md section 11).
// shortcut: no grammar (a regex in a string or a `${}` in a template string is one token);
// use Shiki when test-app can take the dependency.

const KEYWORD = new Set(
  [
    'abstract as async await break case catch class const continue declare default',
    'delete do else enum export extends false finally for from function get if',
    'implements import in instanceof interface let new null of private protected',
    'public readonly return set static super switch this throw true try type typeof',
    'undefined var void while yield',
  ]
    .join(' ')
    .split(' '),
)

// One alternation, in order: comments, strings, numbers, tag names after `<` or `</`, words.
const TOKEN = new RegExp(
  [
    String.raw`(?<com>\/\/[^\n]*|\/\*[\s\S]*?\*\/)`,
    String.raw`(?<str>'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|` + '`(?:\\\\.|[^`\\\\])*`)',
    String.raw`(?<num>\b\d+(?:\.\d+)?\b)`,
    String.raw`(?<=<\/?)(?<tag>[A-Za-z][\w.-]*)`,
    String.raw`(?<word>\b[A-Za-z_$][\w$]*\b)`,
  ].join('|'),
  'g',
)

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!,
  )

const span = (kind: string, text: string) => `<span class="tok-${kind}">${escape(text)}</span>`

/** The source as HTML, with a `tok-*` span on each token. All the other text is escaped. */
export function highlightCode(code: string): string {
  let html = ''
  let last = 0
  for (const match of code.matchAll(TOKEN)) {
    const groups = match.groups!
    const kind = ['com', 'str', 'num', 'tag'].find(name => groups[name] !== undefined)
    const text = match[0]
    html += escape(code.slice(last, match.index))
    if (kind) html += span(kind, text)
    else html += KEYWORD.has(text) ? span('key', text) : escape(text)
    last = match.index + text.length
  }
  return html + escape(code.slice(last))
}
