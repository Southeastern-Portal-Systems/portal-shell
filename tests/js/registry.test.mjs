import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import updatesModule from "../../packs/example/modules/updates.js";
import { buildRegistry, ModuleError, validateModuleDefinition } from "../../shell/registry.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACK = JSON.parse(fs.readFileSync(path.resolve(HERE, "../../packs/example/pack.json"), "utf8"));

function baseDefinition(overrides = {}) {
  return Object.assign(
    {
      id: "notes",
      capabilities: ["nav", "list"],
      api: ["/v1/notes"],
      state: { namespace: "notes" },
      tests: "tests/js/registry.test.mjs",
      slots: {
        nav: { order: 20 },
        list: {
          async load() {
            return { items: [] };
          },
          row() {
            return null;
          },
        },
      },
    },
    overrides,
  );
}

function baseConfig(overrides = {}) {
  return Object.assign(
    {
      id: "notes",
      enabled: true,
      label: "Notes",
      entry: "modules/notes.js",
      capabilities: ["nav", "list"],
    },
    overrides,
  );
}

test("example pack and module validate with the declared label from the pack", () => {
  const registry = buildRegistry(PACK, [updatesModule]);
  assert.deepEqual(registry.errors, []);
  assert.equal(registry.modules.length, 1);
  assert.equal(registry.modules[0].id, "updates");
  assert.equal(registry.modules[0].label, "Updates");
  assert.deepEqual(registry.modules[0].capabilities, [
    "nav",
    "filters",
    "list",
    "detail",
    "refresh",
  ]);
});

test("disabled modules fail closed and missing definitions are reported", () => {
  const pack = {
    modules: [
      { id: "notes", enabled: false, label: "Notes", capabilities: ["nav", "list"] },
      { id: "missing", enabled: true, label: "Missing", capabilities: ["nav", "list"] },
    ],
  };
  const registry = buildRegistry(pack, [baseDefinition()]);
  assert.equal(registry.modules.length, 0);
  assert.deepEqual(registry.disabled, ["notes"]);
  assert.equal(registry.errors.length, 1);
  assert.match(registry.errors[0], /missing module definition: missing/);
});

test("capability limits reject modules that exceed the pack allowlist", () => {
  const pack = {
    modules: [baseConfig({ capabilities: ["nav", "list", "detail"] })],
  };
  // config allows detail, but module only declares nav+list: valid subset.
  assert.equal(buildRegistry(pack, [baseDefinition()]).modules.length, 1);

  const restricted = {
    modules: [baseConfig({ capabilities: ["nav", "list"] })],
  };
  const definition = baseDefinition({ capabilities: ["nav", "list", "detail"] });
  // definition has no detail slot; still invalid because declared capability is not allowed.
  const registry = buildRegistry(restricted, [definition]);
  assert.equal(registry.modules.length, 0);
  assert.match(registry.errors[0], /capability not allowed by pack: detail/);
});

test("unknown capabilities, slots, lifecycle hooks, and endpoints fail closed", () => {
  const cases = [
    [baseDefinition({ capabilities: ["nav", "list", "teleport"] }), /unknown capability/],
    [baseDefinition({ api: ["https://evil.test/v1/notes"] }), /invalid module API path/],
    [baseDefinition({ api: ["/v1/../admin"] }), /invalid module API path/],
    [baseDefinition({ api: ["/v2/notes"] }), /invalid module API path/],
    [baseDefinition({ lifecycle: { onMount() {} } }), /unknown lifecycle hook/],
    [baseDefinition({ lifecycle: { reset: true } }), /must be a function/],
    [baseDefinition({ tests: "" }), /owning tests/],
    [baseDefinition({ id: "Bad ID" }), /invalid module id/],
    [
      baseDefinition({
        capabilities: ["nav", "list", "refresh"],
        slots: {
          nav: {},
          list: baseDefinition().slots.list,
          detail: { render() {} },
        },
      }),
      /slot detail needs capability detail/,
    ],
    [
      baseDefinition({
        capabilities: ["nav"],
        slots: { nav: {}, list: baseDefinition().slots.list },
      }),
      /slot list needs capability list/,
    ],
    [
      baseDefinition({ slots: { nav: {} } }),
      /module needs a list slot/,
    ],
    [
      baseDefinition({
        slots: {
          nav: {},
          list: baseDefinition().slots.list,
          extra: {},
        },
      }),
      /unknown slot: extra/,
    ],
  ];
  for (const [definition, pattern] of cases) {
    assert.throws(
      () => validateModuleDefinition(definition, baseConfig({ capabilities: definition.capabilities })),
      (error) => error instanceof ModuleError && pattern.test(error.message),
      pattern.source,
    );
  }
});

test("duplicate definitions and configs are rejected while valid modules remain", () => {
  const pack = {
    modules: [
      baseConfig({ id: "notes", label: "Notes" }),
      baseConfig({ id: "notes", label: "Notes again" }),
      baseConfig({ id: "other", label: "Other" }),
    ],
  };
  const other = baseDefinition({ id: "other" });
  const registry = buildRegistry(pack, [baseDefinition(), baseDefinition(), other]);
  assert.equal(registry.modules.length, 1);
  assert.equal(registry.modules[0].id, "other");
  assert.equal(registry.errors.length, 3);
  assert.ok(registry.errors.some((message) => /duplicate module definition: notes/.test(message)));
  assert.ok(registry.errors.some((message) => /duplicate module config: notes/.test(message)));
});

test("nav order is applied after validation", () => {
  const pack = {
    modules: [
      baseConfig({ id: "second", label: "Second" }),
      baseConfig({ id: "first", label: "First" }),
    ],
  };
  const second = baseDefinition({ id: "second", slots: { nav: { order: 20 }, list: baseDefinition().slots.list } });
  const first = baseDefinition({ id: "first", slots: { nav: { order: 10 }, list: baseDefinition().slots.list } });
  const registry = buildRegistry(pack, [second, first]);
  assert.deepEqual(registry.modules.map((mod) => mod.id), ["first", "second"]);
});
