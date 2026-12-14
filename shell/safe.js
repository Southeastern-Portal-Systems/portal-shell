/*
 * Portal Shell safe DOM helpers.
 *
 * Every untrusted value is inserted as text or validated before it can become
 * a link/image attribute. There is deliberately no raw-HTML helper here.
 */
export function safeUrl(value, options = {}) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  let url;
  try {
    url = new URL(trimmed);
  } catch (error) {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.protocol === "https:") return url.href;
  if (!options.httpsOnly && url.protocol === "http:") return url.href;
  return null;
}

export function isNode(value) {
  return Boolean(value && typeof value === "object" && typeof value.nodeType === "number");
}

export function createDom(options = {}) {
  const doc = options.document || globalThis.document;
  if (!doc) throw new Error("createDom requires a document");

  function el(tag, props, ...children) {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "text") {
        node.textContent = String(value);
      } else if (key === "class") {
        node.className = String(value);
      } else if (key === "dataset") {
        Object.assign(node.dataset, value);
      } else if (key === "html" || key === "innerHTML" || key === "outerHTML") {
        // Untrusted markup is never accepted by the shell primitive.
        continue;
      } else if (key === "href" || key === "src") {
        const url = safeUrl(String(value));
        if (url) node.setAttribute(key, url);
      } else if (key.startsWith("on")) {
        if (typeof value === "function") {
          node.addEventListener(key.slice(2).toLowerCase(), value);
        }
      } else if (value === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(value));
      }
    }
    for (const child of children.flat(Infinity)) {
      if (child === null || child === undefined || child === false) continue;
      if (isNode(child)) node.append(child);
      else node.append(doc.createTextNode(String(child)));
    }
    return node;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function setText(node, value) {
    if (node) node.textContent = value === null || value === undefined ? "" : String(value);
  }

  return { el, clear, setText, safeUrl };
}
