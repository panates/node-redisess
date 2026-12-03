/**
 * Wraps `obj[name]` and records each call's arguments. With `impl`, calls go to `impl` instead of
 * the original method. `restore()` puts the original back.
 */
export function spyOn(
  obj: any,
  name: string,
  impl?: (...args: any[]) => any,
): { calls: any[][]; restore(): void } {
  const original = obj[name];
  const calls: any[][] = [];
  obj[name] = function (this: any, ...args: any[]) {
    calls.push(args);
    return (impl || original).apply(this, args);
  };
  return {
    calls,
    restore() {
      obj[name] = original;
    },
  };
}
