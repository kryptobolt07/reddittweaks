// Preserve insertion order for live DOM keys without keeping abandoned elements alive.
export class WeakElementMap<K extends object = Element, V = unknown, Entry = [K, V]> {
  #entries = new WeakMap<K, { ref: WeakRef<K>; value: V }>();
  #ordered = new Set<WeakRef<K>>();
  #registry = new FinalizationRegistry<WeakRef<K>>((ref) => this.#ordered.delete(ref));

  get size() {
    return this.#ordered.size;
  }
  has(key: K) {
    return this.#entries.has(key);
  }
  get(key: K) {
    return this.#entries.get(key)?.value;
  }
  set(key: K, value: V) {
    const existing = this.#entries.get(key);
    if (existing) {
      existing.value = value;
      return this;
    }
    const ref = new WeakRef(key);
    this.#entries.set(key, { ref, value });
    this.#ordered.add(ref);
    this.#registry.register(key, ref, ref);
    return this;
  }
  delete(key: K) {
    const entry = this.#entries.get(key);
    if (!entry) return false;
    this.#registry.unregister(entry.ref);
    this.#ordered.delete(entry.ref);
    return this.#entries.delete(key);
  }
  clear() {
    for (const ref of this.#ordered) this.#registry.unregister(ref);
    this.#ordered.clear();
    this.#entries = new WeakMap();
  }
  *keys(): Generator<K, void, unknown> {
    for (const [key] of this as unknown as Iterable<[K, V]>) yield key;
  }
  *[Symbol.iterator](): Generator<Entry, void, unknown> {
    for (const ref of this.#ordered) {
      const key = ref.deref();
      if (key) yield [key, this.#entries.get(key)!.value] as unknown as Entry;
      else this.#ordered.delete(ref);
    }
  }
}
export class WeakElementSet<K extends object = Element> extends WeakElementMap<K, boolean, K> {
  constructor(values: Iterable<K> = []) {
    super();
    for (const value of values) this.add(value);
  }
  add(value: K) {
    this.set(value, true);
    return this;
  }
  keys() {
    return this.values();
  }
  *values(): Generator<K, void, unknown> {
    for (const [key] of super[Symbol.iterator]() as unknown as Generator<[K, boolean], void, unknown>)
      yield key;
  }
  [Symbol.iterator]() {
    return this.values();
  }
}
