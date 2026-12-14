/*
 * Module registration contract.
 *
 * The pack manifest decides which modules are enabled and caps their
 * capabilities. Invalid, missing, duplicate, or capability-exceeding modules
 * fail closed; the shell keeps booting with the modules that validated.
 */
import { validateApiPath } from "./transport.js";

export const ALLOWED_CAPABILITIES = Object.freeze([
  "nav",
  "filters",
  "list",
  "detail",
  "refresh",
]);

const ID_PATTERN = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;
const LIFECYCLE_HOOKS = ["onActivate", "onDeactivate", "reset"];
const SLOT_CAPABILITY = {
  nav: "nav",
  filters: "filters",
  list: "list",
  detail: "detail",
};

export class ModuleError extends Error {
  constructor(message) {
    super(message);
    this.name = "ModuleError";
  }
}

function fail(message) {
  throw new ModuleError(message);
}

function checkLabel(value) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 60;
}

export function validateModuleDefinition(definition, config) {
  if (!definition || typeof definition !== "object" || Array.isArray(definition)) {
    fail("module definition must be an object");
  }
  if (!ID_PATTERN.test(String(definition.id || ""))) fail("invalid module id");
  if (config && definition.id !== config.id) fail("module id does not match pack config");
  const label = config && config.label !== undefined ? config.label : definition.label;
  if (!checkLabel(label)) fail("module label must be a short non-empty string");

  const declared = Array.isArray(definition.capabilities) ? definition.capabilities : null;
  if (!declared || declared.length === 0) fail("capabilities must be a non-empty array");
  for (const capability of declared) {
    if (!ALLOWED_CAPABILITIES.includes(capability)) fail(`unknown capability: ${capability}`);
  }
  const allowed = config && Array.isArray(config.capabilities) ? config.capabilities : declared;
  for (const capability of allowed) {
    if (!ALLOWED_CAPABILITIES.includes(capability)) fail(`unknown allowed capability: ${capability}`);
  }
  for (const capability of declared) {
    if (!allowed.includes(capability)) fail(`capability not allowed by pack: ${capability}`);
  }

  const apis = Array.isArray(definition.api) ? definition.api : [];
  for (const endpoint of apis) {
    if (typeof endpoint !== "string" || !validateApiPath(endpoint)) {
      fail(`invalid module API path: ${String(endpoint)}`);
    }
  }

  const slots = definition.slots;
  if (!slots || typeof slots !== "object" || Array.isArray(slots)) fail("slots must be an object");
  for (const key of Object.keys(slots)) {
    if (!SLOT_CAPABILITY[key]) fail(`unknown slot: ${key}`);
    if (!declared.includes(SLOT_CAPABILITY[key])) fail(`slot ${key} needs capability ${SLOT_CAPABILITY[key]}`);
  }
  if (declared.includes("refresh") && !declared.includes("list")) {
    fail("refresh capability requires list capability");
  }
  if (slots.nav !== undefined) {
    if (!slots.nav || typeof slots.nav !== "object" || Array.isArray(slots.nav)) {
      fail("nav slot must be an object");
    }
    if (slots.nav.order !== undefined && typeof slots.nav.order !== "number") {
      fail("nav order must be a number");
    }
  }
  if (slots.filters !== undefined) {
    if (!slots.filters || typeof slots.filters.render !== "function") {
      fail("filters slot needs render()");
    }
  }
  if (slots.list !== undefined) {
    if (typeof slots.list?.load !== "function" || typeof slots.list?.row !== "function") {
      fail("list slot needs load() and row()");
    }
  }
  if (slots.detail !== undefined && typeof slots.detail.render !== "function") {
    fail("detail slot needs render()");
  }
  if (!slots.nav) fail("module needs a nav slot");
  if (!slots.list) fail("module needs a list slot");
  if (typeof definition.tests !== "string" || !definition.tests.trim()) {
    fail("module must name its owning tests");
  }

  let state = { namespace: definition.id };
  if (definition.state !== undefined) {
    if (!definition.state || typeof definition.state !== "object" || Array.isArray(definition.state)) {
      fail("state must be an object");
    }
    if (definition.state.namespace !== undefined && !ID_PATTERN.test(definition.state.namespace)) {
      fail("invalid state namespace");
    }
    state = { namespace: definition.state.namespace || definition.id };
  }

  const lifecycle = {};
  if (definition.lifecycle !== undefined) {
    if (!definition.lifecycle || typeof definition.lifecycle !== "object") {
      fail("lifecycle must be an object");
    }
    for (const key of Object.keys(definition.lifecycle)) {
      if (!LIFECYCLE_HOOKS.includes(key)) fail(`unknown lifecycle hook: ${key}`);
      if (typeof definition.lifecycle[key] !== "function") fail(`lifecycle ${key} must be a function`);
      lifecycle[key] = definition.lifecycle[key];
    }
  }

  return Object.freeze({
    id: definition.id,
    label: String(label).trim(),
    capabilities: Object.freeze([...declared]),
    api: Object.freeze([...apis]),
    state: Object.freeze({ ...state }),
    lifecycle: Object.freeze(lifecycle),
    slots,
    tests: definition.tests,
    order: slots.nav && typeof slots.nav.order === "number" ? slots.nav.order : 100,
  });
}

export function buildRegistry(packConfig, definitions = []) {
  const modules = [];
  const errors = [];
  const disabled = [];
  const byId = new Map();
  const duplicateIds = new Set();
  for (const definition of definitions) {
    if (!definition || typeof definition !== "object") {
      errors.push("module definition must be an object");
      continue;
    }
    if (byId.has(definition.id) || duplicateIds.has(definition.id)) {
      errors.push(`duplicate module definition: ${definition.id}`);
      duplicateIds.add(definition.id);
      byId.delete(definition.id);
      continue;
    }
    byId.set(definition.id, definition);
  }

  const configs = Array.isArray(packConfig?.modules) ? packConfig.modules : [];
  if (!Array.isArray(packConfig?.modules)) errors.push("pack manifest has no modules list");
  const seen = new Set();
  configs.forEach((entry, index) => {
    const id = entry && typeof entry === "object" ? entry.id : undefined;
    if (!ID_PATTERN.test(String(id || ""))) {
      errors.push(`module config #${index + 1} has an invalid id`);
      return;
    }
    if (seen.has(id)) {
      errors.push(`duplicate module config: ${id}`);
      return;
    }
    seen.add(id);
    if (entry.enabled !== true) {
      disabled.push(id);
      return;
    }
    const definition = byId.get(id);
    if (!definition) {
      errors.push(`missing module definition: ${id}`);
      return;
    }
    try {
      modules.push(validateModuleDefinition(definition, entry));
    } catch (error) {
      errors.push(`${id}: ${error.message}`);
    }
  });

  modules.sort((left, right) => left.order - right.order);
  return { modules, errors, disabled };
}
