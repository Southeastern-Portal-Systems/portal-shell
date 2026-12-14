import test from "node:test";
import assert from "node:assert/strict";

import {
  ApiError,
  createDevAuth,
  createTransport,
  toQuery,
  validateApiPath,
} from "../../shell/transport.js";
import { FakeStorage } from "./fake_dom.mjs";

test("validateApiPath accepts only same-origin /v1/* requests", () => {
  assert.equal(validateApiPath("/v1/items?sort=newest"), "/v1/items?sort=newest");
  assert.equal(validateApiPath("/v1/items/abc"), "/v1/items/abc");
  for (const bad of [
    "https://evil.test/v1/items",
    "//evil.test/v1/items",
    "/v2/items",
    "/v1",
    "/v1/../admin",
    "/v1/items#frag",
    "/v1/items\\..\\admin",
    "/v1/items\n",
    "",
    null,
  ]) {
    assert.equal(validateApiPath(bad), null, String(bad));
  }
});

test("dev auth persists on loopback and keeps other origins session-scoped", () => {
  const local = new FakeStorage();
  const session = new FakeStorage();
  const loopback = createDevAuth({
    tokenKey: "app.token",
    profileKey: "app.profile",
    tokenHeader: "X-App-Token",
    profileHeader: "X-App-Profile",
    localStore: local,
    sessionStore: session,
    hostname: "127.0.0.1",
  });
  loopback.save("local-token", "adult");
  assert.equal(loopback.isLoopback, true);
  assert.equal(local.getItem("app.token"), "local-token");
  assert.equal(session.getItem("app.token"), null);
  assert.deepEqual(loopback.headers(), {
    "X-App-Token": "local-token",
    "X-App-Profile": "adult",
  });
  loopback.clear();
  assert.equal(local.getItem("app.token"), null);
  assert.equal(local.getItem("app.profile"), null);

  const remote = createDevAuth({
    tokenKey: "app.token",
    profileKey: "app.profile",
    tokenHeader: "X-App-Token",
    profileHeader: "X-App-Profile",
    localStore: local,
    sessionStore: session,
    hostname: "portal.example.test",
  });
  remote.save("session-token", "");
  assert.equal(remote.isLoopback, false);
  assert.equal(local.getItem("app.token"), null);
  assert.equal(session.getItem("app.token"), "session-token");
  assert.equal(remote.profile(), "");
  assert.deepEqual(remote.headers(), { "X-App-Token": "session-token" });
  remote.clear();
  assert.equal(session.getItem("app.token"), null);
});

test("dev auth tolerates blocked storage", () => {
  const blocked = new FakeStorage({ throwOnAccess: true });
  const auth = createDevAuth({
    tokenKey: "app.token",
    profileKey: "app.profile",
    tokenHeader: "X-App-Token",
    profileHeader: "X-App-Profile",
    localStore: blocked,
    sessionStore: blocked,
    hostname: "127.0.0.1",
  });
  assert.equal(auth.token(), "");
  assert.doesNotThrow(() => auth.save("token", "profile"));
  assert.deepEqual(auth.headers(), {});
});

test("transport adds generic auth/JSON headers, supports etag and 304/204", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith("/v1/items?") && init.headers["If-None-Match"] === "etag-1") {
      return {
        status: 304,
        ok: false,
        headers: { get: (name) => (name === "ETag" ? "etag-1" : null) },
      };
    }
    if (url === "/v1/delete") return { status: 204, ok: true, headers: { get: () => null } };
    return {
      status: 200,
      ok: true,
      headers: { get: () => null },
      async json() {
        return { items: [{ id: "1" }] };
      },
    };
  };
  const auth = { headers: () => ({ "X-App-Token": "secret" }) };
  const transport = createTransport({ auth, fetchImpl });
  const result = await transport.request("/v1/items?sort=newest");
  assert.deepEqual(result, { items: [{ id: "1" }] });
  assert.equal(calls[0].url, "/v1/items?sort=newest");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.headers["X-App-Token"], "secret");
  assert.equal(calls[0].init.headers.Accept, "application/json");

  const notModified = await transport.request("/v1/items?sort=newest", { etag: "etag-1" });
  assert.deepEqual(notModified, { notModified: true, etag: "etag-1" });
  assert.equal(calls[1].init.headers["If-None-Match"], "etag-1");

  const deleted = await transport.request("/v1/delete", { method: "delete" });
  assert.equal(deleted, null);
  assert.equal(calls[2].init.method, "DELETE");

  await transport.request("/v1/items", { method: "POST", body: { hello: "world" } });
  assert.equal(calls[3].init.headers["Content-Type"], "application/json");
  assert.equal(calls[3].init.body, JSON.stringify({ hello: "world" }));
});

test("transport rejects unsafe paths before calling fetch and normalizes API errors", async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    if (url === "/v1/detail-string") {
      return {
        status: 422,
        ok: false,
        statusText: "Unprocessable",
        json: async () => ({ detail: "bad input" }),
      };
    }
    if (url === "/v1/detail-list") {
      return {
        status: 400,
        ok: false,
        statusText: "Bad Request",
        json: async () => ({ detail: [{ msg: "one" }, { msg: "two" }] }),
      };
    }
    if (url === "/v1/bad-json") {
      return {
        status: 200,
        ok: true,
        headers: { get: () => null },
        async json() {
          throw new SyntaxError("bad json");
        },
      };
    }
    return { status: 500, ok: false, statusText: "Server Error", json: async () => ({}) };
  };
  const transport = createTransport({ fetchImpl, auth: { headers: () => ({}) } });
  await assert.rejects(() => transport.request("https://evil.test/v1/x"), TypeError);
  assert.equal(calls, 0);

  await assert.rejects(
    () => transport.request("/v1/detail-string"),
    (error) => error instanceof ApiError && error.status === 422 && error.detail === "bad input",
  );
  await assert.rejects(
    () => transport.request("/v1/detail-list"),
    (error) => error instanceof ApiError && error.detail === "one; two",
  );
  await assert.rejects(
    () => transport.request("/v1/bad-json"),
    (error) => error instanceof ApiError && error.detail === "Invalid JSON response",
  );
  await assert.rejects(
    () => transport.request("/v1/plain-error"),
    (error) => error instanceof ApiError && error.status === 500,
  );
});

test("toQuery skips empty values but keeps zero and true", () => {
  assert.equal(
    toQuery({ sort: "newest", cursor: "", limit: 0, archived: false, active: true, empty: null }),
    "sort=newest&limit=0&active=true",
  );
});
