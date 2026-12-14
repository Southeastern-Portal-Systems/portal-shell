/*
 * Niche-free shell lifecycle.
 *
 * The shell owns chrome, session bootstrap, module slots, list/detail state,
 * stale-response guards, scroll preservation, settings, status and toasts.
 * Modules own only their domain loading and renderers behind the registered
 * contract.
 */
import { createDom, safeUrl } from "./safe.js";
import { createPreferences, safeStorage } from "./prefs.js";
import { ApiError, toQuery, validateApiPath } from "./transport.js";

const INTERNAL_ORIGIN = `https:${"/".repeat(2)}portal.invalid`;

function itemKey(item, index) {
  if (item && item.id !== undefined && item.id !== null) return String(item.id);
  return `#${index}`;
}

function errorMessage(error) {
  if (error instanceof ApiError) return error.detail || error.message;
  if (error && typeof error.message === "string" && error.message) return error.message;
  return "Network error";
}

export function createShell(options) {
  const doc = options.doc;
  const win = options.win;
  const pack = options.pack || {};
  const registry = options.registry || { modules: [], errors: [], disabled: [] };
  const transport = options.transport;
  const auth = options.auth;
  const localStore = options.localStore || safeStorage(win, "localStorage");
  const rootPrefs = createPreferences(localStore, `portalShell.${pack.id || "pack"}`);
  const dom = createDom({ document: doc });
  const { el, clear, setText } = dom;
  const $ = (id) => doc.getElementById(id);

  const modules = registry.modules || [];
  const moduleStates = new Map();
  const contexts = new Map();
  const tabs = new Map();
  const state = {
    activeId: null,
    identity: null,
    signedIn: false,
    installPrompt: null,
    ready: false,
  };

  function say(message) {
    setText($("status-message"), message);
  }

  function setStatus(text, stateName) {
    setText($("api-status-text"), text);
    const chipNode = $("api-status");
    if (chipNode) chipNode.dataset.state = stateName;
  }

  function toast(message, kind) {
    const region = $("toast-region");
    if (!region) return;
    const node = el("div", {
      class: "toast",
      dataset: { kind: kind || "info" },
      text: message,
    });
    region.append(node);
    const schedule = win && typeof win.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
    schedule(() => {
      if (typeof node.remove === "function") node.remove();
    }, 4200);
  }

  function fail(error, prefix) {
    const message = errorMessage(error);
    say(`${prefix}: ${message}`);
    toast(`${prefix}: ${message}`, "error");
  }

  function chip(text, variant) {
    return el("span", { class: `chip${variant ? ` chip--${variant}` : ""}`, text });
  }

  function stateCard(title, body, retry) {
    return el(
      "div",
      { class: "state-card" },
      el("strong", { text: title }),
      el("span", { text: body }),
      retry
        ? el("button", { type: "button", class: "text-button", text: "Retry", onclick: retry })
        : null,
    );
  }

  function scopedApi(mod) {
    return async (path, requestOptions) => {
      const safePath = validateApiPath(path);
      if (!safePath) throw new TypeError("Module API path must be relative /v1/*");
      const pathname = new URL(safePath, INTERNAL_ORIGIN).pathname;
      const allowed = mod.api.some((endpoint) => {
        const basePath = new URL(endpoint, INTERNAL_ORIGIN).pathname;
        return pathname === basePath || pathname.startsWith(`${basePath}/`);
      });
      if (!allowed) throw new TypeError(`Module ${mod.id} called an undeclared API path`);
      return transport.request(safePath, requestOptions);
    };
  }

  function buildContexts() {
    for (const mod of modules) {
      moduleStates.set(mod.id, {
        items: [],
        cursor: null,
        loaded: false,
        loading: false,
        error: null,
        requestId: 0,
        selectedId: null,
        selectedItem: null,
        detailData: null,
        detailError: null,
        detailLoading: false,
        detailRequestId: 0,
      });
      const stateSlice = {};
      const modulePrefs = createPreferences(
        localStore,
        `portalShell.${pack.id || "pack"}.module.${mod.state.namespace}`,
      );
      const ctx = {
        moduleId: mod.id,
        el,
        clear,
        safeUrl,
        toQuery,
        chip: (text, variant) => chip(text, variant),
        api: scopedApi(mod),
        prefs: modulePrefs,
        state: stateSlice,
        toast,
        say,
        refresh: () => refresh(mod.id),
      };
      contexts.set(mod.id, ctx);
    }
  }

  function activeModule() {
    return modules.find((mod) => mod.id === state.activeId) || null;
  }

  function callLifecycle(mod, hook) {
    const fn = mod.lifecycle && mod.lifecycle[hook];
    if (typeof fn !== "function") return;
    try {
      fn(contexts.get(mod.id));
    } catch (error) {
      fail(error, mod.label);
    }
  }

  function resetAllModules() {
    for (const mod of modules) {
      const mstate = moduleStates.get(mod.id);
      mstate.items = [];
      mstate.cursor = null;
      mstate.loaded = false;
      mstate.loading = false;
      mstate.error = null;
      mstate.requestId += 1;
      mstate.selectedId = null;
      mstate.selectedItem = null;
      mstate.detailData = null;
      mstate.detailError = null;
      mstate.detailLoading = false;
      mstate.detailRequestId += 1;
      const ctx = contexts.get(mod.id);
      if (ctx) {
        for (const key of Object.keys(ctx.state)) delete ctx.state[key];
      }
      callLifecycle(mod, "reset");
    }
  }

  function applyTheme(theme) {
    const next = theme === "light" ? "light" : "dark";
    doc.documentElement.dataset.theme = next;
    const select = $("theme-select");
    if (select) select.value = next;
    rootPrefs.set("theme", next);
  }

  function identityText() {
    const who = state.identity || {};
    return who.display_name || who.name || who.subject || who.email || "Signed in";
  }

  function identityDetail() {
    const who = state.identity || {};
    if (who.detail) return String(who.detail);
    if (who.source) return String(who.source);
    if (who.dev) return "Local development session";
    return "Authenticated session";
  }

  function updateIdentity() {
    const display = state.signedIn ? identityText() : "Not signed in";
    setText($("status-identity"), display);
    setText($("rail-profile"), state.signedIn ? display : auth.isLoopback ? "Local dev" : "Signed out");
    setText($("identity-name"), display);
    setText($("identity-detail"), state.signedIn ? identityDetail() : "");
    setText(
      $("identity-source"),
      state.signedIn ? identityDetail() : auth.isLoopback ? "Local development" : "Not signed in",
    );
    const panel = $("dev-panel");
    if (panel) panel.hidden = !(auth.isLoopback || (state.identity && state.identity.dev));
    const tokenInput = $("dev-token");
    if (tokenInput) tokenInput.value = auth.token();
  }

  function renderTabs() {
    const container = $("tabs");
    clear(container);
    tabs.clear();
    for (const mod of modules) {
      const button = el("button", {
        id: `tab-${mod.id}`,
        type: "button",
        class: "tab",
        role: "tab",
        dataset: { tab: mod.id },
        "aria-selected": "false",
        "aria-controls": "workspace",
        text: mod.label,
      });
      button.addEventListener("click", () => activate(mod.id));
      tabs.set(mod.id, button);
      container.append(button);
    }
  }

  function renderFilters(mod) {
    const slot = $("filters-slot");
    if (!slot) return;
    clear(slot);
    if (!mod.slots.filters) return;
    try {
      const node = mod.slots.filters.render(contexts.get(mod.id));
      if (node) slot.append(node);
    } catch (error) {
      slot.append(stateCard("Filters unavailable", errorMessage(error)));
    }
  }

  function showPane(pane) {
    if (doc.body && doc.body.dataset) doc.body.dataset.pane = pane;
    const back = $("back-btn");
    if (!back) return;
    const narrow = !win || typeof win.innerWidth !== "number" || win.innerWidth <= 860;
    back.hidden = pane !== "detail" || !narrow;
  }

  function renderDetail() {
    const body = $("detail-body");
    const empty = $("detail-empty");
    const mod = activeModule();
    const mstate = mod ? moduleStates.get(mod.id) : null;
    if (!body || !empty) return;
    setText($("detail-empty-title"), mod?.slots.detail?.emptyTitle || "Select an item");
    setText(
      $("detail-empty-body"),
      mod?.slots.detail?.empty || "Choose an item from the list to see its details.",
    );
    if (!mod || !mstate || !mstate.selectedId) {
      body.hidden = true;
      clear(body);
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    body.hidden = false;
    clear(body);
    if (mstate.detailLoading) {
      body.setAttribute("aria-busy", "true");
      body.append(el("div", { class: "skeleton skeleton-row", "aria-hidden": "true" }));
      return;
    }
    body.setAttribute("aria-busy", "false");
    if (mstate.detailError) {
      body.append(stateCard("This item did not load", errorMessage(mstate.detailError)));
      return;
    }
    if (!mod.slots.detail) {
      body.append(stateCard("No detail view", "This module does not provide a detail renderer."));
      return;
    }
    try {
      const node = mod.slots.detail.render(mstate.detailData, contexts.get(mod.id));
      if (node) body.append(node);
    } catch (error) {
      body.append(stateCard("This item did not render", errorMessage(error)));
    }
  }

  function renderList() {
    const list = $("list-slot");
    if (!list) return;
    const mod = activeModule();
    const scrollTop = typeof list.scrollTop === "number" ? list.scrollTop : 0;
    clear(list);
    if (!mod) {
      list.setAttribute("aria-busy", "false");
      list.append(stateCard("No modules enabled", "Add an enabled module to this pack manifest."));
      return;
    }
    const mstate = moduleStates.get(mod.id);
    list.setAttribute("aria-busy", mstate.loading ? "true" : "false");
    if (!state.signedIn) {
      list.append(
        stateCard(
          "Sign in to continue",
          "Use your organization's sign-in or the local development token in Settings.",
        ),
      );
      return;
    }
    if (mstate.error && !mstate.items.length) {
      list.append(
        stateCard(
          `${mod.label} did not load`,
          errorMessage(mstate.error),
          () => loadList(mod, { append: false }),
        ),
      );
      return;
    }
    if (mstate.loading && !mstate.items.length) {
      for (let index = 0; index < 6; index += 1) {
        list.append(el("div", { class: "skeleton skeleton-row", "aria-hidden": "true" }));
      }
      return;
    }
    if (!mstate.items.length) {
      list.append(
        stateCard(
          mod.slots.list.emptyTitle || "Nothing here yet",
          mod.slots.list.empty || "Items will appear here when they are available.",
        ),
      );
      return;
    }
    const listSlot = mod.slots.list;
    mstate.items.forEach((item, index) => {
      const key = itemKey(item, index);
      const selected = mstate.selectedId === key;
      let content;
      try {
        content = listSlot.row(item, contexts.get(mod.id));
      } catch (error) {
        content = el("span", { class: "muted small", text: "This row could not be rendered." });
      }
      if (mod.slots.detail) {
        const button = el(
          "button",
          {
            type: "button",
            class: "row",
            "aria-current": selected ? "true" : "false",
            onclick: () => selectItem(mod, item, key),
          },
          content,
        );
        list.append(el("div", { role: "listitem" }, button));
      } else {
        list.append(el("div", { role: "listitem" }, el("div", { class: "row" }, content)));
      }
    });
    if (mstate.cursor) {
      list.append(
        el("button", {
          type: "button",
          class: "text-button load-more",
          text: "Load more",
          onclick: () => loadList(mod, { append: true }),
        }),
      );
    }
    list.scrollTop = scrollTop;
  }

  async function loadList(mod, options = {}) {
    const mstate = moduleStates.get(mod.id);
    if (!mstate || !mod.slots.list) return;
    const append = options.append === true;
    if (append && (mstate.loading || !mstate.cursor)) return;
    const requestId = mstate.requestId + 1;
    mstate.requestId = requestId;
    mstate.loading = true;
    mstate.error = null;
    if (!append) mstate.cursor = null;
    if (activeModule() && activeModule().id === mod.id) renderList();
    try {
      const baseCtx = contexts.get(mod.id);
      const requestCtx = Object.assign({}, baseCtx, { cursor: append ? mstate.cursor : null });
      const payload = (await mod.slots.list.load(requestCtx)) || {};
      if (requestId !== mstate.requestId) return;
      const incoming = Array.isArray(payload.items) ? payload.items : [];
      mstate.items = append ? mstate.items.concat(incoming) : incoming;
      mstate.cursor = payload.next_cursor || null;
      mstate.loaded = true;
      mstate.error = null;
      if (activeModule() && activeModule().id === mod.id) {
        setText($("view-count"), String(mstate.items.length));
      }
      setText($("rail-sync"), "Just now");
      say(`${mod.label} updated · ${mstate.items.length} items`);
      if (
        mstate.selectedId &&
        !mstate.items.some((item, index) => itemKey(item, index) === mstate.selectedId)
      ) {
        mstate.selectedId = null;
        mstate.selectedItem = null;
        mstate.detailData = null;
        mstate.detailError = null;
        mstate.detailLoading = false;
        mstate.detailRequestId += 1;
        if (activeModule() && activeModule().id === mod.id) {
          renderDetail();
          showPane("list");
        }
      }
    } catch (error) {
      if (requestId !== mstate.requestId) return;
      mstate.error = error;
      fail(error, mod.label);
    } finally {
      if (requestId === mstate.requestId) {
        mstate.loading = false;
        if (activeModule() && activeModule().id === mod.id) renderList();
      }
    }
  }

  async function selectItem(mod, item, key) {
    const mstate = moduleStates.get(mod.id);
    if (!mstate || !mod.slots.detail) return;
    mstate.selectedId = key;
    mstate.selectedItem = item;
    mstate.detailData = null;
    mstate.detailError = null;
    mstate.detailLoading = true;
    const requestId = mstate.detailRequestId + 1;
    mstate.detailRequestId = requestId;
    renderList();
    showPane("detail");
    renderDetail();
    try {
      const ctx = contexts.get(mod.id);
      const data = mod.slots.detail.load ? await mod.slots.detail.load(item, ctx) : item;
      if (requestId !== mstate.detailRequestId) return;
      mstate.detailData = data;
      mstate.detailError = null;
    } catch (error) {
      if (requestId !== mstate.detailRequestId) return;
      mstate.detailData = null;
      mstate.detailError = error;
      fail(error, mod.label);
    } finally {
      if (requestId === mstate.detailRequestId) {
        mstate.detailLoading = false;
        if (activeModule() && activeModule().id === mod.id) renderDetail();
      }
    }
  }

  function clearSelection(mod, options = {}) {
    const mstate = moduleStates.get(mod.id);
    if (!mstate) return;
    mstate.selectedId = null;
    mstate.selectedItem = null;
    mstate.detailData = null;
    mstate.detailError = null;
    mstate.detailLoading = false;
    mstate.detailRequestId += 1;
    if (activeModule() && activeModule().id === mod.id) {
      renderList();
      renderDetail();
      if (!options.keepPane) showPane("list");
    }
  }

  async function activate(moduleId) {
    const next = modules.find((mod) => mod.id === moduleId);
    if (!next) return false;
    const previous = activeModule();
    if (previous && previous.id !== next.id) callLifecycle(previous, "onDeactivate");
    state.activeId = next.id;
    if (doc.body && doc.body.dataset) doc.body.dataset.tab = next.id;
    for (const [id, button] of tabs) {
      button.setAttribute("aria-selected", id === next.id ? "true" : "false");
    }
    const mstate = moduleStates.get(next.id);
    mstate.selectedId = null;
    mstate.selectedItem = null;
    mstate.detailData = null;
    mstate.detailError = null;
    mstate.detailLoading = false;
    mstate.detailRequestId += 1;
    setText($("view-title"), next.slots.list.title || next.label);
    setText($("view-count"), String(mstate.items.length));
    renderFilters(next);
    renderList();
    renderDetail();
    showPane("list");
    callLifecycle(next, "onActivate");
    if (state.signedIn && !mstate.loaded && !mstate.loading) {
      await loadList(next, { append: false });
    }
    return true;
  }

  async function refresh(moduleId) {
    const mod = moduleId ? modules.find((entry) => entry.id === moduleId) : activeModule();
    if (!mod || !state.signedIn) return false;
    await loadList(mod, { append: false });
    return true;
  }

  async function loadSession() {
    try {
      const who = await transport.request("/v1/whoami");
      state.identity = who || {};
      state.signedIn = true;
      updateIdentity();
      setStatus("Online", "ok");
      return true;
    } catch (error) {
      state.identity = null;
      state.signedIn = false;
      resetAllModules();
      updateIdentity();
      if (error instanceof ApiError && error.status === 401) {
        setStatus("Sign in required", "warn");
        say(
          auth.isLoopback
            ? "Add the local development token in Settings to continue."
            : "Sign in to continue.",
        );
      } else {
        setStatus("Offline", "error");
        fail(error, "Session");
      }
      if (state.activeId) {
        renderList();
        renderDetail();
        showPane("list");
      }
      return false;
    }
  }

  async function boot() {
    const brand = pack.brand || {};
    doc.title = brand.title || brand.name || "Portal";
    setText($("brand-name"), brand.name || "Portal");
    buildContexts();
    applyTheme(rootPrefs.get("theme", ["dark", "light"], brand.themeDefault === "light" ? "light" : "dark"));
    bindStatic();
    renderTabs();
    const signedIn = await loadSession();
    if (!signedIn) {
      state.activeId = modules.length ? modules[0].id : null;
      if (state.activeId) {
        for (const [id, button] of tabs) {
          button.setAttribute("aria-selected", id === state.activeId ? "true" : "false");
        }
        const mod = modules[0];
        setText($("view-title"), mod.slots.list.title || mod.label);
        renderFilters(mod);
      }
      renderList();
      renderDetail();
      state.ready = true;
      return controller;
    }
    const params = new URLSearchParams(win.location.search || "");
    const requested = params.get("tab");
    const first = modules.find((mod) => mod.id === requested) || modules[0];
    if (first) {
      await activate(first.id);
      const wanted = params.get("item");
      if (wanted) {
        const mstate = moduleStates.get(first.id);
        const index = mstate.items.findIndex((item, position) => itemKey(item, position) === wanted);
        if (index >= 0) {
          await selectItem(first, mstate.items[index], itemKey(mstate.items[index], index));
        }
      }
    } else {
      state.activeId = null;
      renderList();
      renderDetail();
    }
    state.ready = true;
    return controller;
  }

  function reloadPage() {
    if (win && win.location && typeof win.location.reload === "function") win.location.reload();
  }

  function bindStatic() {
    const settingsButton = $("settings-btn");
    if (settingsButton) {
      settingsButton.addEventListener("click", () => {
        updateIdentity();
        const select = $("theme-select");
        if (select) select.value = doc.documentElement.dataset.theme || "dark";
        const dialog = $("settings-dialog");
        if (dialog && !dialog.open && typeof dialog.showModal === "function") dialog.showModal();
      });
    }
    const themeSelect = $("theme-select");
    if (themeSelect) themeSelect.addEventListener("change", (event) => applyTheme(event.target.value));
    const devApply = $("dev-apply");
    if (devApply) {
      devApply.addEventListener("click", () => {
        const input = $("dev-token");
        auth.save(input ? input.value.trim() : "", auth.profile());
        reloadPage();
      });
    }
    const devClear = $("dev-clear");
    if (devClear) {
      devClear.addEventListener("click", () => {
        auth.clear();
        reloadPage();
      });
    }
    const back = $("back-btn");
    if (back) back.addEventListener("click", () => showPane("list"));
    const install = $("install-btn");
    if (install) {
      install.addEventListener("click", async () => {
        if (!state.installPrompt) return;
        state.installPrompt.prompt();
        try {
          await state.installPrompt.userChoice;
        } catch (error) {
          /* prompt dismissal is not an error */
        }
        state.installPrompt = null;
        install.hidden = true;
      });
    }
    if (win && typeof win.addEventListener === "function") {
      win.addEventListener("beforeinstallprompt", (event) => {
        event.preventDefault();
        state.installPrompt = event;
        if (install) install.hidden = false;
      });
      win.addEventListener("appinstalled", () => {
        state.installPrompt = null;
        if (install) install.hidden = true;
        toast("App installed");
      });
      win.addEventListener("online", () => {
        if (state.signedIn) setStatus("Online", "ok");
      });
      win.addEventListener("offline", () => setStatus("Offline", "error"));
      win.addEventListener("resize", () => {
        const current = doc.body && doc.body.dataset ? doc.body.dataset.pane : "list";
        showPane(current || "list");
      });
      win.addEventListener("keydown", (event) => {
        const tag = (event.target && event.target.tagName) || "";
        const dialog = $("settings-dialog");
        const pane = doc.body && doc.body.dataset ? doc.body.dataset.pane : "list";
        if (event.key === "Escape" && pane === "detail" && !(dialog && dialog.open)) {
          showPane("list");
        }
        if (
          event.key === "r" &&
          !["INPUT", "TEXTAREA", "SELECT"].includes(tag) &&
          !event.metaKey &&
          !event.ctrlKey
        ) {
          refresh();
        }
      });
    }
  }

  const controller = {
    state,
    modules,
    boot,
    activate,
    refresh,
    loadSession,
    loadList: (moduleId, options) => {
      const mod = modules.find((entry) => entry.id === moduleId) || activeModule();
      return mod ? loadList(mod, options) : Promise.resolve();
    },
    selectItem,
    clearSelection: (moduleId) => {
      const mod = modules.find((entry) => entry.id === moduleId) || activeModule();
      if (mod) clearSelection(mod);
    },
    showPane,
  };

  return controller;
}
