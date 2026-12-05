export function createOwnedTimeout(schedule = setTimeout, cancel = clearTimeout) {
  let active = null;
  return Object.freeze({
    start(generation, callback, delayMs = 30_000) {
      if (!Number.isSafeInteger(generation) || generation < 1 || typeof callback !== 'function') throw new TypeError('Invalid timeout owner');
      if (!Number.isSafeInteger(delayMs) || delayMs < 1 || delayMs > 30_000) throw new RangeError('Timeout must be between 1 and 30000ms');
      this.clear();
      const owner = { generation, handle: null };
      owner.handle = schedule(() => {
        if (active !== owner) return;
        active = null;
        callback(generation);
      }, delayMs);
      active = owner;
    },
    clear(generation) {
      if (!active || (generation !== undefined && active.generation !== generation)) return false;
      cancel(active.handle);
      active = null;
      return true;
    },
    owner() { return active?.generation ?? null; },
  });
}
