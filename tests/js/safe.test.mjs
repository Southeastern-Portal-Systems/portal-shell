import test from "node:test";
import assert from "node:assert/strict";

import { createDom, safeUrl } from "../../shell/safe.js";
import { FakeDocument } from "./fake_dom.mjs";

test("safeUrl allows only http(s) URLs without embedded credentials", () => {
  assert.equal(safeUrl("https://example.test/a?b=1"), "https://example.test/a?b=1");
  assert.equal(safeUrl(" http://example.test/ "), "http://example.test/");
  assert.equal(safeUrl("http://example.test/", { httpsOnly: true }), null);
  assert.equal(safeUrl("https://user:pass@example.test/"), null);
  for (const bad of [
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "file:///C:/secret.txt",
    "/relative/path",
    "//example.test/x",
    "",
    null,
    42,
  ]) {
    assert.equal(safeUrl(bad), null, String(bad));
  }
});

test("el renders untrusted values as text and never accepts raw markup", () => {
  const doc = new FakeDocument();
  const { el, clear, setText } = createDom({ document: doc });
  const hostile = '<img src=x onerror="alert(1)">';
  const node = el(
    "div",
    { class: "row", dataset: { id: "1" }, text: hostile, html: "<b>raw</b>", innerHTML: "<i>x</i>" },
    "<script>alert(1)</script>",
  );
  assert.equal(node.tagName, "DIV");
  assert.equal(node.className, "row");
  assert.equal(node.dataset.id, "1");
  assert.equal(node.children.length, 0);
  assert.equal(node.textContent, `${hostile}<script>alert(1)</script>`);
  assert.equal(node.getAttribute("html"), null);
  assert.equal(node.getAttribute("innerHTML"), null);
});

test("el validates link attributes and only binds function event handlers", () => {
  const doc = new FakeDocument();
  const { el, clear, setText } = createDom({ document: doc });
  const unsafe = el("a", { href: "javascript:alert(1)", text: "bad" });
  assert.equal(unsafe.getAttribute("href"), null);
  const safe = el("a", { href: "https://example.test/x", rel: "noopener noreferrer", text: "ok" });
  assert.equal(safe.getAttribute("href"), "https://example.test/x");
  const stringHandler = el("button", { onclick: "alert(1)", text: "x" });
  assert.equal(stringHandler.listeners.get("click"), undefined);
  let clicks = 0;
  const functional = el("button", {
    type: "button",
    onclick: () => {
      clicks += 1;
    },
  });
  functional.trigger("click");
  assert.equal(clicks, 1);
  assert.equal(functional.getAttribute("disabled"), null);
  const disabled = el("button", { disabled: true });
  assert.equal(disabled.getAttribute("disabled"), "");
  const parent = doc.createElement("div");
  parent.append(doc.createElement("span"), doc.createElement("span"));
  clear(parent);
  assert.equal(parent.children.length, 0);
  const target = doc.createElement("p");
  setText(target, "<b>text only</b>");
  assert.equal(target.textContent, "<b>text only</b>");
});
