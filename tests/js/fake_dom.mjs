/* Minimal DOM/window fakes for zero-dependency Node tests. */
export class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this._text = String(text);
    this.parentNode = null;
  }

  get textContent() {
    return this._text;
  }

  set textContent(value) {
    this._text = value === null || value === undefined ? "" : String(value);
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
}

export class FakeElement {
  constructor(tag, ownerDocument) {
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.childNodes = [];
    this.attributes = new Map();
    this.dataset = {};
    this.listeners = new Map();
    this._textContent = "";
    this._id = "";
    this.className = "";
    this.parentNode = null;
    this.scrollTop = 0;
    this.hidden = false;
    this.value = "";
    this.checked = false;
    this.open = false;
    this.disabled = false;
  }

  get firstChild() {
    return this.childNodes[0] || null;
  }

  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }

  get id() {
    return this._id;
  }

  set id(value) {
    const text = String(value || "");
    if (this._id && this.ownerDocument) this.ownerDocument.byId.delete(this._id);
    this._id = text;
    if (text) {
      this.attributes.set("id", text);
      if (this.ownerDocument) this.ownerDocument.byId.set(text, this);
    }
  }

  get textContent() {
    return this.childNodes.map((node) => node.textContent).join("");
  }

  set textContent(value) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this._textContent = value === null || value === undefined ? "" : String(value);
    if (this._textContent) this.append(new FakeText(this._textContent));
  }

  setAttribute(name, value) {
    const key = String(name);
    if (key === "id") {
      this.id = value;
      return;
    }
    if (key === "class") {
      this.className = String(value);
      return;
    }
    this.attributes.set(key, String(value));
  }

  getAttribute(name) {
    const key = String(name);
    if (key === "id") return this.id || null;
    if (key === "class") return this.className || null;
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }

  removeAttribute(name) {
    const key = String(name);
    if (key === "id") this.id = "";
    else if (key === "class") this.className = "";
    else this.attributes.delete(key);
  }

  append(...nodes) {
    for (const node of nodes) {
      const child =
        node && typeof node === "object" && typeof node.nodeType === "number"
          ? node
          : new FakeText(node);
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
    }
  }

  removeChild(child) {
    const index = this.childNodes.indexOf(child);
    if (index >= 0) {
      this.childNodes.splice(index, 1);
      child.parentNode = null;
    }
    return child;
  }

  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  addEventListener(type, handler) {
    const list = this.listeners.get(type) || [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  dispatchEvent(event) {
    const type = typeof event === "string" ? event : event.type;
    const payload =
      typeof event === "string"
        ? { type, target: this, preventDefault() {} }
        : Object.assign({ target: this, preventDefault() {} }, event);
    const results = [];
    for (const handler of this.listeners.get(type) || []) {
      results.push(handler(payload));
    }
    return results;
  }

  async trigger(type, patch = {}) {
    const results = this.dispatchEvent(Object.assign({ type }, patch));
    return Promise.all(results);
  }

  showModal() {
    this.open = true;
  }

  close() {
    this.open = false;
  }
}

export class FakeDocument {
  constructor() {
    this.byId = new Map();
    this.listeners = new Map();
    this.documentElement = new FakeElement("html", this);
    this.body = new FakeElement("body", this);
    this.title = "";
    this.baseURI = "https://portal.invalid/app/";
  }

  createElement(tag) {
    return new FakeElement(tag, this);
  }

  createTextNode(text) {
    return new FakeText(text);
  }

  getElementById(id) {
    return this.byId.get(id) || null;
  }

  addEventListener(type, handler) {
    const list = this.listeners.get(type) || [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  createElementWithId(tag, id, parent = this.body) {
    const node = this.createElement(tag);
    if (id) node.id = id;
    if (parent) parent.append(node);
    return node;
  }
}

export class FakeStorage {
  constructor(options = {}) {
    this.map = new Map();
    this.throwOnAccess = options.throwOnAccess === true;
  }

  getItem(key) {
    if (this.throwOnAccess) throw new Error("blocked");
    return this.map.has(key) ? this.map.get(key) : null;
  }

  setItem(key, value) {
    if (this.throwOnAccess) throw new Error("blocked");
    this.map.set(key, String(value));
  }

  removeItem(key) {
    if (this.throwOnAccess) throw new Error("blocked");
    this.map.delete(key);
  }

  clear() {
    this.map.clear();
  }

  snapshot() {
    return Object.fromEntries(this.map.entries());
  }
}

export function createFakeWindow(options = {}) {
  const hostname = options.hostname || "portal.invalid";
  const listeners = new Map();
  const win = {
    location: {
      hostname,
      search: options.search || "",
      origin: `https://${hostname}`,
      reloadCount: 0,
      reload() {
        this.reloadCount += 1;
      },
    },
    localStorage: options.localStorage || new FakeStorage(),
    sessionStorage: options.sessionStorage || new FakeStorage(),
    innerWidth: options.innerWidth || 1200,
    navigator: {},
    setTimeout() {
      return 1;
    },
    clearTimeout() {},
    matchMedia() {
      return { matches: false, addEventListener() {} };
    },
    addEventListener(type, handler) {
      const list = listeners.get(type) || [];
      list.push(handler);
      listeners.set(type, list);
    },
    dispatchEvent(type, event = {}) {
      const results = [];
      for (const handler of listeners.get(type) || []) {
        results.push(handler(Object.assign({ type, preventDefault() {} }, event)));
      }
      return results;
    },
    listeners,
  };
  return win;
}

export const SHELL_ELEMENT_TAGS = {
  "brand-name": "span",
  tabs: "nav",
  "api-status": "span",
  "api-status-text": "span",
  "install-btn": "button",
  "settings-btn": "button",
  "view-title": "h1",
  "view-count": "span",
  "filters-slot": "div",
  "list-slot": "div",
  "rail-profile": "span",
  "rail-sync": "span",
  "back-btn": "button",
  "detail-empty": "div",
  "detail-empty-title": "h2",
  "detail-empty-body": "p",
  "detail-body": "article",
  "status-identity": "span",
  "status-message": "span",
  "status-mode": "span",
  "settings-dialog": "dialog",
  "identity-name": "strong",
  "identity-detail": "span",
  "identity-source": "p",
  "theme-select": "select",
  "dev-panel": "section",
  "dev-token": "input",
  "dev-apply": "button",
  "dev-clear": "button",
  "toast-region": "div",
};

export function buildShellDocument() {
  const doc = new FakeDocument();
  doc.body.dataset.pane = "list";
  doc.documentElement.dataset.theme = "dark";
  for (const [id, tag] of Object.entries(SHELL_ELEMENT_TAGS)) {
    doc.createElementWithId(tag, id);
  }
  return doc;
}

export async function flushMicrotasks(rounds = 4) {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve();
  }
}
