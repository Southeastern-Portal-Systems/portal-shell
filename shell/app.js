/*
 * Portal Shell entry point.
 *
 * Loads the client pack manifest, imports only enabled module entries, builds
 * the validated registry, creates the transport/session and boots the shell.
 */
import { safeStorage } from "./prefs.js";
import { buildRegistry } from "./registry.js";
import { createShell } from "./shell.js";
import { createDevAuth, createTransport } from "./transport.js";

export async function loadPack(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
  const response = await fetchImpl("./pack.json", {
    cache: "no-store",
    credentials: "same-origin",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Pack manifest failed to load (${response.status})`);
  return response.json();
}

function safeEntry(entry) {
  return (
    typeof entry === "string" &&
    /^modules\/[a-z0-9][a-z0-9._/-]*\.js$/.test(entry) &&
    !entry.includes("..")
  );
}

export async function loadModules(pack) {
  const definitions = [];
  const entries = Array.isArray(pack && pack.modules) ? pack.modules : [];
  for (const config of entries) {
    if (!config || config.enabled !== true) continue;
    if (!safeEntry(config.entry)) continue;
    try {
      const url = new URL(`./${config.entry}`, import.meta.url).href;
      const loaded = await import(url);
      if (loaded && loaded.default) definitions.push(loaded.default);
    } catch (error) {
      /* the registry reports a missing/invalid module and the shell keeps booting */
    }
  }
  return definitions;
}

export async function registerServiceWorker(win, doc) {
  const nav = win && win.navigator;
  if (!nav || !nav.serviceWorker || typeof nav.serviceWorker.register !== "function") {
    return false;
  }
  try {
    await nav.serviceWorker.register(new URL("sw.js", doc.baseURI).href, { scope: "/app/" });
    return true;
  } catch (error) {
    /* insecure context or blocked worker: the shell still works online */
    return false;
  }
}

export async function bootPortalShell(options = {}) {
  const doc = options.document || document;
  const win = options.window || window;
  const pack = options.pack || (await loadPack({ fetchImpl: options.fetchImpl }));
  const definitions = options.definitions || (await loadModules(pack));
  const registry = buildRegistry(pack, definitions);
  const localStore = options.localStore || safeStorage(win, "localStorage");
  const sessionStore = options.sessionStore || safeStorage(win, "sessionStorage");
  const authConfig = pack.auth || {};
  const auth = createDevAuth({
    tokenKey: authConfig.tokenKey,
    profileKey: authConfig.profileKey,
    tokenHeader: authConfig.tokenHeader,
    profileHeader: authConfig.profileHeader,
    localStore,
    sessionStore,
    hostname: win.location ? win.location.hostname : "",
  });
  const transport = createTransport({ auth, fetchImpl: options.fetchImpl });
  const shell = createShell({
    doc,
    win,
    pack,
    registry,
    transport,
    auth,
    localStore,
  });
  if (options.registerServiceWorker !== false) {
    registerServiceWorker(win, doc);
  }
  await shell.boot();
  return { shell, registry, auth, transport };
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  bootPortalShell().catch((error) => {
    const message = document.getElementById("status-message");
    if (message) message.textContent = `Startup failed: ${error && error.message ? error.message : "unknown error"}`;
  });
}
