import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import updatesModule from "../../packs/example/modules/updates.js";
import { buildRegistry } from "../../shell/registry.js";
import { createShell } from "../../shell/shell.js";
import { ApiError, createDevAuth } from "../../shell/transport.js";
import {
  buildShellDocument,
  createFakeWindow,
  flushMicrotasks,
} from "./fake_dom.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLE_PACK = JSON.parse(
  fs.readFileSync(path.resolve(HERE, "../../packs/example/pack.json"), "utf8"),
);

const SAMPLE_ITEMS = [
  {
    id: "item-2",
    title: "Second item",
    category: "Schedule",
    published_at: "2026-12-14T09:00:00Z",
    summary: "Newer item",
  },
  {
    id: "item-1",
    title: "First item",
    category: "Notice",
    published_at: "2026-12-11T09:00:00Z",
    summary: "Older item",
  },
];

function makePack(modules) {
  return Object.assign({}, EXAMPLE_PACK, { modules });
}

function makeShell(options = {}) {
  const doc = options.doc || buildShellDocument();
  const win = options.win || createFakeWindow({ hostname: "127.0.0.1" });
  const pack = options.pack || EXAMPLE_PACK;
  const definitions = options.definitions || [updatesModule];
  const registry = options.registry || buildRegistry(pack, definitions);
  const auth =
    options.auth ||
    createDevAuth({
      tokenKey: pack.auth.tokenKey,
      profileKey: pack.auth.profileKey,
      tokenHeader: pack.auth.tokenHeader,
      profileHeader: pack.auth.profileHeader,
      localStore: win.localStorage,
      sessionStore: win.sessionStorage,
      hostname: win.location.hostname,
    });
  const transport = options.transport;
  const shell = createShell({
    doc,
    win,
    pack,
    registry,
    transport,
    auth,
    localStore: win.localStorage,
  });
  return { doc, win, pack, registry, auth, transport, shell };
}

function itemTransport(options = {}) {
  const calls = [];
  const items = options.items || SAMPLE_ITEMS;
  let signedIn = options.signedIn !== false;
  const transport = {
    async request(apiPath, requestOptions) {
      calls.push({ path: apiPath, options: requestOptions });
      if (apiPath === "/v1/whoami") {
        if (!signedIn) throw new ApiError(401, "Sign in required");
        return { display_name: "Preview user", detail: "Test session", dev: true };
      }
      if (apiPath.startsWith("/v1/items?")) {
        const itemCalls = calls.filter((call) => call.path.startsWith("/v1/items?")).length;
        if (options.deferred && itemCalls === 2) {
          return options.deferred.promise;
        }
        const query = new URLSearchParams(apiPath.split("?")[1]);
        const sort = query.get("sort") || "newest";
        const sorted = [...items].sort((left, right) => {
          const delta = left.published_at.localeCompare(right.published_at);
          return sort === "oldest" ? delta : -delta;
        });
        return { items: sorted, next_cursor: options.nextCursor || null };
      }
      if (apiPath.startsWith("/v1/items/")) {
        if (options.detailError) throw new ApiError(500, options.detailError);
        const id = decodeURIComponent(apiPath.slice("/v1/items/".length));
        const found = items.find((item) => item.id === id);
        if (!found) throw new ApiError(404, "Item not found");
        return Object.assign({}, found, { body: `Body for ${id}` });
      }
      throw new Error(`unexpected request: ${apiPath}`);
    },
  };
  return {
    transport,
    calls,
    setSignedIn(value) {
      signedIn = value;
    },
  };
}

function rows(doc) {
  return doc.getElementById("list-slot").children;
}

test("boot renders pack brand, session, filters, list and detail with scroll preservation", async () => {
  const fake = itemTransport();
  const { doc, win, shell } = makeShell({ transport: fake.transport });
  await shell.boot();

  assert.equal(doc.title, "Example Portal");
  assert.equal(doc.getElementById("brand-name").textContent, "Example Portal");
  assert.equal(doc.getElementById("api-status-text").textContent, "Online");
  assert.equal(doc.getElementById("status-identity").textContent, "Preview user");
  assert.equal(doc.getElementById("view-title").textContent, "Updates");
  assert.equal(doc.getElementById("view-count").textContent, "2");
  assert.equal(doc.getElementById("tabs").children.length, 1);
  assert.equal(doc.getElementById("tabs").children[0].textContent, "Updates");
  assert.equal(doc.getElementById("tabs").children[0].getAttribute("aria-selected"), "true");
  assert.equal(doc.getElementById("dev-panel").hidden, false);

  assert.equal(rows(doc).length, 2);
  assert.equal(rows(doc)[0].getAttribute("role"), "listitem");
  assert.match(rows(doc)[0].children[0].textContent, /Second item/);

  const sortSelect = doc.getElementById("updates-sort");
  assert.ok(sortSelect, "filters slot renders the module sort control");

  const list = doc.getElementById("list-slot");
  list.scrollTop = 42;
  const firstRowButton = rows(doc)[0].children[0];
  await firstRowButton.trigger("click");

  assert.equal(list.scrollTop, 42, "selecting an item must not jump the list");
  assert.equal(doc.body.dataset.pane, "detail");
  assert.equal(doc.getElementById("detail-empty").hidden, true);
  assert.equal(doc.getElementById("detail-body").hidden, false);
  assert.match(doc.getElementById("detail-body").textContent, /Second item/);
  assert.match(doc.getElementById("detail-body").textContent, /Body for item-2/);
  assert.equal(doc.getElementById("detail-body").textContent.includes("Newer item"), true);
  assert.equal(
    fake.calls.some((call) => call.path === "/v1/items/item-2"),
    true,
    "detail loader uses the module endpoint",
  );
  assert.equal(win.location.reloadCount, 0);
});

test("sort changes persist through module preferences and refresh the active list", async () => {
  const fake = itemTransport();
  const { doc, win, shell } = makeShell({ transport: fake.transport });
  await shell.boot();
  const select = doc.getElementById("updates-sort");
  select.value = "oldest";
  await select.trigger("change");
  await flushMicrotasks();

  const lastItemCall = fake.calls.filter((call) => call.path.startsWith("/v1/items?")).at(-1);
  assert.match(lastItemCall.path, /sort=oldest/);
  assert.equal(win.localStorage.getItem("portalShell.example.module.updates.sort"), "oldest");
  assert.match(rows(doc)[0].children[0].textContent, /First item/);
});

test("stale list responses are ignored by request id guard", async () => {
  let resolveFirst;
  const deferred = {
    promise: new Promise((resolve) => {
      resolveFirst = resolve;
    }),
  };
  const fake = itemTransport({ deferred });
  const { doc, shell } = makeShell({ transport: fake.transport });
  await shell.boot();

  const first = shell.refresh();
  const second = shell.refresh();
  await second;
  assert.match(rows(doc)[0].children[0].textContent, /Second item/);
  resolveFirst({
    items: [{ id: "stale", title: "Stale item", published_at: "2026-01-01T00:00:00Z" }],
    next_cursor: null,
  });
  await first;
  assert.match(rows(doc)[0].children[0].textContent, /Second item/);
  assert.equal(doc.getElementById("list-slot").textContent.includes("Stale item"), false);
});

test("module switching cleans selection and invokes lifecycle hooks", async () => {
  const hooks = [];
  const notesModule = {
    id: "notes",
    capabilities: ["nav", "list", "detail"],
    api: ["/v1/notes"],
    tests: "tests/js/shell.test.mjs",
    slots: {
      nav: { order: 20 },
      list: {
        title: "Notes",
        async load() {
          return { items: [{ id: "n1", title: "Note one" }], next_cursor: null };
        },
        row(item, ctx) {
          return ctx.el("span", { class: "row-title", text: item.title });
        },
      },
      detail: {
        render(item, ctx) {
          return ctx.el("h2", { class: "detail-title", text: item.title });
        },
      },
    },
    lifecycle: {
      onActivate() {
        hooks.push("notes:activate");
      },
      onDeactivate() {
        hooks.push("notes:deactivate");
      },
      reset() {
        hooks.push("notes:reset");
      },
    },
  };
  const pack = makePack([
    {
      id: "updates",
      enabled: true,
      label: "Updates",
      entry: "modules/updates.js",
      capabilities: ["nav", "filters", "list", "detail", "refresh"],
    },
    {
      id: "notes",
      enabled: true,
      label: "Notes",
      entry: "modules/notes.js",
      capabilities: ["nav", "list", "detail"],
    },
    {
      id: "hidden",
      enabled: false,
      label: "Hidden",
      entry: "modules/hidden.js",
      capabilities: ["nav", "list"],
    },
  ]);
  const fake = itemTransport();
  const originalRequest = fake.transport.request;
  fake.transport.request = async (apiPath, requestOptions) => {
    if (apiPath === "/v1/notes") return { items: [{ id: "n1", title: "Note one" }], next_cursor: null };
    return originalRequest(apiPath, requestOptions);
  };
  const { doc, shell } = makeShell({
    pack,
    definitions: [updatesModule, notesModule],
    transport: fake.transport,
  });
  await shell.boot();
  assert.equal(doc.getElementById("tabs").children.length, 2);

  // Select an item in Updates, then switch tabs.
  await rows(doc)[0].children[0].trigger("click");
  assert.equal(doc.body.dataset.pane, "detail");
  const updatesTab = doc.getElementById("tab-updates");
  const notesTab = doc.getElementById("tab-notes");
  await notesTab.trigger("click");
  assert.deepEqual(hooks, ["notes:activate"]);
  assert.equal(notesTab.getAttribute("aria-selected"), "true");
  assert.equal(updatesTab.getAttribute("aria-selected"), "false");
  assert.equal(doc.getElementById("view-title").textContent, "Notes");
  assert.equal(doc.getElementById("detail-empty").hidden, false);
  assert.equal(doc.getElementById("detail-body").hidden, true);
  assert.equal(rows(doc).length, 1);

  await updatesTab.trigger("click");
  assert.deepEqual(hooks, ["notes:activate", "notes:deactivate"]);
  assert.equal(doc.getElementById("view-title").textContent, "Updates");

  // Losing the session resets module state and returns to the sign-in state.
  fake.setSignedIn(false);
  await shell.loadSession();
  assert.deepEqual(hooks, ["notes:activate", "notes:deactivate", "notes:reset"]);
  assert.equal(doc.getElementById("api-status-text").textContent, "Sign in required");
  assert.match(doc.getElementById("list-slot").textContent, /Sign in to continue/);
  assert.equal(doc.getElementById("detail-empty").hidden, false);
});

test("detail load failures and empty module lists render safe states", async () => {
  const fake = itemTransport({ detailError: "detail unavailable" });
  const { doc, shell } = makeShell({ transport: fake.transport });
  await shell.boot();
  await rows(doc)[0].children[0].trigger("click");
  assert.match(doc.getElementById("detail-body").textContent, /This item did not load/);
  assert.match(doc.getElementById("detail-body").textContent, /detail unavailable/);

  const emptyPack = makePack([]);
  const emptyFake = itemTransport();
  const empty = makeShell({
    pack: emptyPack,
    definitions: [],
    transport: emptyFake.transport,
  });
  await empty.shell.boot();
  assert.match(empty.doc.getElementById("list-slot").textContent, /No modules enabled/);
  assert.equal(empty.doc.getElementById("tabs").children.length, 0);
});

test("signed-out boot shows sign-in state and loopback dev panel", async () => {
  const fake = itemTransport({ signedIn: false });
  const { doc, win, shell } = makeShell({ transport: fake.transport });
  await shell.boot();
  assert.equal(doc.getElementById("api-status-text").textContent, "Sign in required");
  assert.equal(doc.getElementById("dev-panel").hidden, false);
  assert.match(doc.getElementById("list-slot").textContent, /Sign in to continue/);
  assert.equal(
    fake.calls.some((call) => call.path.startsWith("/v1/items")),
    false,
  );
  assert.equal(win.localStorage.getItem("portalShell.example.theme"), "dark");

  const remoteWin = createFakeWindow({ hostname: "portal.example.test" });
  const remote = makeShell({ win: remoteWin, transport: fake.transport });
  await remote.shell.boot();
  assert.equal(remote.doc.getElementById("dev-panel").hidden, true);
  assert.equal(remote.doc.getElementById("status-message").textContent, "Sign in to continue.");
});

test("mobile back button and deep-link query select the requested module/item", async () => {
  const fake = itemTransport();
  const win = createFakeWindow({ hostname: "127.0.0.1", search: "?tab=updates&item=item-1", innerWidth: 600 });
  const { doc, shell } = makeShell({ win, transport: fake.transport });
  await shell.boot();
  assert.equal(doc.body.dataset.pane, "detail");
  assert.match(doc.getElementById("detail-body").textContent, /First item/);
  assert.equal(doc.getElementById("back-btn").hidden, false);
  await doc.getElementById("back-btn").trigger("click");
  assert.equal(doc.body.dataset.pane, "list");
});
