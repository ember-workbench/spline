/**
 * The component of a type in a map of an app, or undefined. An object has names that no app gave,
 * such as `constructor` and `toString`: a type with such a name gets no component from them.
 */
export function componentOf<Component>(
  types: Readonly<Record<string, Component>> | undefined,
  type: string,
): Component | undefined {
  if (!types || (type in Object.prototype && !Object.hasOwn(types, type))) return undefined
  return types[type]
}
