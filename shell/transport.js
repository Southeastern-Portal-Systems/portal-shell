/*
 * Generic API transport and loopback dev-auth store.
 *
 * Module requests are same-origin relative paths under /v1/*. The transport
 * never accepts an absolute origin, keeps credentials same-origin, and exposes
 * ETag/304 and JSON error handling for every module.
 */
export class ApiError extends Error {
  constructor(status, detail) {
    super(detail || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail || "";
  }
}

const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "::1", "[::1]"];

function read(store, key) {
  if (!store) return "";
  try {
    return store.getItem(key) || "";
  } catch (error) {
    return "";
  }
}

function write(store, key, value) {
  if (!store) return;
  try {
    if (value) store.setItem(key, value);
    else store.removeItem(key);
  } catch (error) {
    /* storage can be blocked; the session remains usable for this page */
  }
}

export function createDevAuth(options) {
  const tokenKey = options.tokenKey;
  const profileKey = options.profileKey;
  const tokenHeader = options.tokenHeader;
  const profileHeader = options.profileHeader;
  const localStore = options.localStore || null;
  const sessionStore = options.sessionStore || null;
  const loopbackHosts = options.loopbackHosts || LOOPBACK_HOSTS;
  const isLoopback = loopbackHosts.includes(options.hostname);

  function store() {
    return isLoopback ? localStore : sessionStore;
  }

  function token() {
    return read(store(), tokenKey);
  }

  function profile() {
    return read(store(), profileKey);
  }

  function headers() {
    const output = {};
    const currentToken = token();
    const currentProfile = profile();
    if (currentToken) output[tokenHeader] = currentToken;
    if (currentProfile) output[profileHeader] = currentProfile;
    return output;
  }

  function save(nextToken, nextProfile) {
    const active = store();
    write(active, tokenKey, nextToken || "");
    write(active, profileKey, nextProfile || "");
    if (active !== sessionStore) {
      write(sessionStore, tokenKey, "");
      write(sessionStore, profileKey, "");
    }
    if (active !== localStore) {
      write(localStore, tokenKey, "");
      write(localStore, profileKey, "");
    }
  }

  function clear() {
    for (const target of [localStore, sessionStore]) {
      write(target, tokenKey, "");
      write(target, profileKey, "");
    }
  }

  return { isLoopback, token, profile, headers, save, clear };
}

const INTERNAL_ORIGIN = `https:${"/".repeat(2)}portal.invalid`;

export function validateApiPath(path, apiPrefix = "/v1") {
  if (typeof path !== "string" || !path) return null;
  if (/[\s\x00-\x1f]/.test(path)) return null;
  if (path.includes("\\") || path.includes("#") || path.includes("..")) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(path, `${INTERNAL_ORIGIN}${apiPrefix}/`);
  } catch (error) {
    return null;
  }
  if (parsed.origin !== INTERNAL_ORIGIN) return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.pathname !== apiPrefix && !parsed.pathname.startsWith(`${apiPrefix}/`)) return null;
  if (parsed.pathname === apiPrefix) return null;
  const segments = parsed.pathname.split("/");
  if (segments.includes("..") || segments.includes(".")) return null;
  const query = parsed.search || "";
  return `${parsed.pathname}${query}`;
}

export function toQuery(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value === null || value === undefined || value === "" || value === false) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text;
}

export function createTransport(options) {
  const auth = options.auth || { headers: () => ({}) };
  const fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
  const apiPrefix = options.apiPrefix || "/v1";

  async function request(path, requestOptions = {}) {
    const safePath = validateApiPath(path, apiPrefix);
    if (!safePath) throw new TypeError("API path must be a relative /v1/* path");
    const method = String(requestOptions.method || "GET").toUpperCase();
    const headers = Object.assign({ Accept: "application/json" }, auth.headers());
    if (requestOptions.body !== undefined) headers["Content-Type"] = "application/json";
    if (requestOptions.etag) headers["If-None-Match"] = requestOptions.etag;
    if (requestOptions.headers) Object.assign(headers, requestOptions.headers);
    const init = {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers,
    };
    if (requestOptions.body !== undefined) init.body = JSON.stringify(requestOptions.body);
    if (requestOptions.signal) init.signal = requestOptions.signal;
    const response = await fetchImpl(safePath, init);
    if (response.status === 304) {
      return { notModified: true, etag: response.headers.get("ETag") };
    }
    if (response.status === 204) return null;
    if (!response.ok) {
      let detail = "";
      try {
        const payload = await response.json();
        if (typeof payload.detail === "string") detail = payload.detail;
        else if (Array.isArray(payload.detail)) {
          detail = payload.detail.map((item) => item.msg || String(item)).join("; ");
        }
      } catch (error) {
        detail = response.statusText || "";
      }
      throw new ApiError(response.status, detail);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new ApiError(response.status, "Invalid JSON response");
    }
  }

  return { request };
}
