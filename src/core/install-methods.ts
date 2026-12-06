// Install object-literal method groups on a class prototype exactly as class syntax would define them:
// non-enumerable, writable and configurable, with getters and setters kept as accessors. Large controllers
// keep their constructor and core methods in the class and move cohesive method groups into their own modules.
export function installMethods(
  target: abstract new (...args: never[]) => unknown,
  ...groups: object[]
): void {
  const proto = target.prototype as object;
  for (const group of groups)
    for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(group))) {
      if (Object.hasOwn(proto, name)) throw new Error(`${target.name}.${name} is defined twice`);
      Object.defineProperty(proto, name, { ...descriptor, enumerable: false });
    }
}
