// Runs tasks one after another per key, so overlapping read-modify-write cycles on the same storage record cannot
// interleave. A failed task rejects only its own caller: the next task still runs, and the failure is not re-raised
// on the shared tail. An idle key is dropped from the map once its last task settles.
export function createSerialQueue<K = string>() {
  const queues = new Map<K, Promise<unknown>>();
  return function serial<T>(key: K, task: () => T): Promise<Awaited<T>> {
    const run = (queues.get(key) || Promise.resolve()).then(task),
      tail = run.catch(() => {});
    queues.set(key, tail);
    tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return run as Promise<Awaited<T>>;
  };
}
