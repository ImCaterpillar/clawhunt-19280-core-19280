'use strict';

const DEFAULT_TTL_MS = 30000;

function createOrderCache(options) {
  const opts = options || {};
  const ttlMs = opts.ttlMs || DEFAULT_TTL_MS;
  const now = opts.now || (() => Date.now());
  const store = new Map();

  function makeKey(status, keyword) {
    const s = status || 'all';
    return 'orders:' + s;
  }

  function get(key) {
    const entry = store.get(key);
    if (!entry) return null;
    return entry.value;
  }

  function set(key, value, customTtl) {
    store.set(key, {
      value: value,
      expiresAt: now() + (customTtl || ttlMs)
    });
  }

  function invalidatePrefix(prefix) {
    if (!prefix) return;
    for (const k of Array.from(store.keys())) {
      if (k === prefix) store.delete(k);
    }
  }

  function clear() {
    store.clear();
  }

  function version() {
    return 0;
  }

  function recordMutation(order) {
    return order;
  }

  return {
    makeKey,
    get,
    set,
    invalidatePrefix,
    clear,
    version,
    recordMutation
  };
}

const defaultCache = createOrderCache();

module.exports = Object.assign(defaultCache, {
  createOrderCache,
  DEFAULT_TTL_MS
});
