/** The class that the app gives a node or an edge, with a space before it, or nothing. */
export const classOf = (item: object): string =>
  'class' in item && typeof item.class === 'string' ? ` ${item.class}` : ''

/** The class `name` with a space before it when `on` is true, or nothing. */
export const classIf = (name: string, on: boolean): string => (on ? ` ${name}` : '')
