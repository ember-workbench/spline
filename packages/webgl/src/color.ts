/** A color as four floats from 0 to 1: red, green, blue and alpha (not premultiplied). */
export type RGBA = [r: number, g: number, b: number, a: number]

type RGB = [number, number, number]

const clamp = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value)

/** The named colors that a computed style or a chart token can give. */
const NAMED: Record<string, RGBA> = {
  transparent: [0, 0, 0, 0],
  black: [0, 0, 0, 1],
  white: [1, 1, 1, 1],
  red: [1, 0, 0, 1],
  lime: [0, 1, 0, 1],
  green: [0, 128 / 255, 0, 1],
  blue: [0, 0, 1, 1],
  yellow: [1, 1, 0, 1],
  cyan: [0, 1, 1, 1],
  aqua: [0, 1, 1, 1],
  magenta: [1, 0, 1, 1],
  fuchsia: [1, 0, 1, 1],
  orange: [1, 165 / 255, 0, 1],
  purple: [128 / 255, 0, 128 / 255, 1],
  gray: [128 / 255, 128 / 255, 128 / 255, 1],
  grey: [128 / 255, 128 / 255, 128 / 255, 1],
  silver: [192 / 255, 192 / 255, 192 / 255, 1],
  navy: [0, 0, 128 / 255, 1],
  teal: [0, 128 / 255, 128 / 255, 1],
  maroon: [128 / 255, 0, 0, 1],
  olive: [128 / 255, 128 / 255, 0, 1],
}

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i

/** A number with a unit: `''`, `%`, `deg`, `rad`, `grad` or `turn`. */
interface Token {
  value: number
  unit: string
}

/** A number with an optional unit, or null. */
function token(text: string): Token | null {
  if (text === 'none') return { value: 0, unit: '' }
  const found = NUMBER.exec(text)
  if (!found) return null
  const unit = text.slice(found[0].length).toLowerCase()
  if (!['', '%', 'deg', 'rad', 'grad', 'turn'].includes(unit)) return null
  return { value: Number(found[0]), unit }
}

/** A value that is a number, or a percentage of `full`. */
function scaled(part: Token, full: number): number | null {
  if (part.unit === '%') return (part.value / 100) * full
  return part.unit === '' ? part.value : null
}

/** A hue in degrees. */
function hue(part: Token): number | null {
  switch (part.unit) {
    case '':
    case 'deg':
      return part.value
    case 'rad':
      return (part.value * 180) / Math.PI
    case 'grad':
      return part.value * 0.9
    case 'turn':
      return part.value * 360
    default:
      return null
  }
}

function hex(text: string): RGBA | null {
  if (!/^#[\da-f]+$/i.test(text)) return null
  const digits = text.slice(1)
  if (![3, 4, 6, 8].includes(digits.length)) return null
  const pairs = digits.length <= 4 ? [...digits].map(d => d + d) : (digits.match(/../g) ?? [])
  const values = pairs.map(pair => parseInt(pair, 16) / 255)
  return [values[0]!, values[1]!, values[2]!, values[3] ?? 1]
}

/** The sRGB transfer function, from a linear value. */
const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055)

/** OKLab to sRGB (Björn Ottosson's matrices). */
function oklabToRgb(l: number, a: number, b: number): RGB {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b
  const s_ = l - 0.0894841775 * a - 1.291485548 * b
  const [L, M, S] = [l_ ** 3, m_ ** 3, s_ ** 3]
  return [
    gamma(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    gamma(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    gamma(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
  ]
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return [f(0), f(8), f(4)]
}

type Tokens = readonly [Token, Token, Token]

function rgbOf(parts: Tokens): RGB | null {
  const values = parts.map(part => scaled(part, 255))
  if (values.some(value => value === null)) return null
  return values.map(value => value! / 255) as RGB
}

function hslOf([t0, t1, t2]: Tokens): RGB | null {
  const h = hue(t0)
  const s = scaled(t1, 100)
  const l = scaled(t2, 100)
  if (h === null || s === null || l === null) return null
  return hslToRgb(((h % 360) + 360) % 360, s / 100, l / 100)
}

function oklabOf([t0, t1, t2]: Tokens): RGB | null {
  const l = scaled(t0, 1)
  const a = scaled(t1, 0.4)
  const b = scaled(t2, 0.4)
  return l === null || a === null || b === null ? null : oklabToRgb(l, a, b)
}

function oklchOf([t0, t1, t2]: Tokens): RGB | null {
  const l = scaled(t0, 1)
  const c = scaled(t1, 0.4)
  const h = hue(t2)
  if (l === null || c === null || h === null) return null
  const radians = (h * Math.PI) / 180
  return oklabToRgb(l, c * Math.cos(radians), c * Math.sin(radians))
}

/** The channels of a color function, or null for a bad part or an unknown function. */
function channelsOf(name: string, parts: Tokens): RGB | null {
  switch (name) {
    case 'rgb':
    case 'rgba':
      return rgbOf(parts)
    case 'hsl':
    case 'hsla':
      return hslOf(parts)
    case 'oklab':
      return oklabOf(parts)
    case 'oklch':
      return oklchOf(parts)
    default:
      return null
  }
}

/** The alpha of a color function: 1 with no text, or null for a bad one. */
function alphaOf(text: string | undefined): number | null {
  if (text === undefined) return 1
  const parsed = token(text)
  return parsed && scaled(parsed, 1)
}

/** The three channels and the text of the alpha, or null when the count is not 3. */
function splitBody(body: string): { channels: string[]; alpha: string | undefined } | null {
  const [main = '', alphaText] = body.split('/')
  const channels = main.split(/[\s,]+/).filter(Boolean)
  // The legacy form puts the alpha after a fourth comma.
  const alpha = alphaText?.trim() ?? (channels.length === 4 ? channels.pop() : undefined)
  return channels.length === 3 ? { channels, alpha } : null
}

function functional(name: string, body: string): RGBA | null {
  const split = splitBody(body)
  if (!split) return null
  const parts = split.channels.map(token)
  if (parts.includes(null)) return null
  const alpha = alphaOf(split.alpha)
  const rgb = channelsOf(name, parts as unknown as Tokens)
  if (alpha === null || !rgb) return null
  return [clamp(rgb[0]), clamp(rgb[1]), clamp(rgb[2]), clamp(alpha)]
}

/**
 * Parses a CSS color: hex, `rgb()`, `rgba()`, `hsl()`, `hsla()`, `oklab()`, `oklch()` and the
 * common named colors. Gives null for any other value, such as `var(--chart-1)`: read the
 * custom property with `getComputedStyle` first.
 */
export function parseCssColor(input: string): RGBA | null {
  const text = input.trim().toLowerCase()
  if (!text) return null
  if (text.startsWith('#')) return hex(text)
  const named = Object.hasOwn(NAMED, text) ? NAMED[text] : undefined
  if (named) return [...named]
  const found = /^([a-z]+)\((.*)\)$/.exec(text)
  return found ? functional(found[1]!, found[2]!) : null
}
