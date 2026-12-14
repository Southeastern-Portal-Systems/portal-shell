/*
 * Namespaced, failure-tolerant preference storage.
 *
 * Preferences are UI choices only (theme, list sort/filter); auth tokens are
 * handled by transport.js under the loopback-only rule.
 */
function storageOrNull(getter) {
  try {
    return getter() || null;
  } catch (error) {
    return null;
  }
}

export function createPreferences(storage, prefix) {
  const namespace = String(prefix || "portalShell");

  function key(name) {
    return `${namespace}.${name}`;
  }

  return {
    get(name, allowed, fallback) {
      const store = storageOrNull(() => storage);
      if (!store) return fallback;
      try {
        const raw = store.getItem(key(name));
        if (allowed && !allowed.includes(raw)) return fallback;
        return raw === null ? fallback : raw;
      } catch (error) {
        return fallback;
      }
    },
    set(name, value) {
      const store = storageOrNull(() => storage);
      if (!store) return;
      try {
        store.setItem(key(name), String(value));
      } catch (error) {
        /* storage can be blocked; the in-page value still applies */
      }
    },
    remove(name) {
      const store = storageOrNull(() => storage);
      if (!store) return;
      try {
        store.removeItem(key(name));
      } catch (error) {
        /* nothing to clear */
      }
    },
  };
}

export function safeStorage(windowLike, kind) {
  try {
    return windowLike ? windowLike[kind] || null : null;
  } catch (error) {
    return null;
  }
}
