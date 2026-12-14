/*
 * Example niche-free module.
 *
 * Demonstrates the module contract: list/filter/detail slots, namespaced
 * preferences, declared /v1/* endpoints, and safe text-only rendering.
 */
const SORT_KEY = "sort";
const SORTS = ["newest", "oldest"];

function currentSort(ctx) {
  return ctx.prefs.get(SORT_KEY, SORTS, "newest");
}

function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const updatesModule = {
  id: "updates",
  capabilities: ["nav", "filters", "list", "detail", "refresh"],
  api: ["/v1/items"],
  state: { namespace: "updates" },
  tests: "tests/js/shell.test.mjs",
  slots: {
    nav: { order: 10 },
    filters: {
      render(ctx) {
        const select = ctx.el("select", { id: "updates-sort", "aria-label": "Sort updates" });
        for (const [value, label] of [
          ["newest", "Newest first"],
          ["oldest", "Oldest first"],
        ]) {
          select.append(
            ctx.el("option", {
              value,
              text: label,
              selected: value === currentSort(ctx),
            }),
          );
        }
        select.addEventListener("change", () => {
          ctx.prefs.set(SORT_KEY, select.value);
          return ctx.refresh();
        });
        return ctx.el(
          "div",
          { class: "filters" },
          ctx.el("div", { class: "filter-row" },
            ctx.el("label", { class: "field compact" },
              ctx.el("span", { text: "Sort" }),
              select,
            ),
          ),
        );
      },
    },
    list: {
      title: "Updates",
      emptyTitle: "No updates yet",
      empty: "Items published by this deployment will appear here.",
      async load(ctx) {
        const query = ctx.toQuery({
          sort: currentSort(ctx),
          limit: 50,
          cursor: ctx.cursor || "",
        });
        const payload = await ctx.api(`/v1/items?${query}`);
        return {
          items: Array.isArray(payload && payload.items) ? payload.items : [],
          next_cursor: (payload && payload.next_cursor) || null,
        };
      },
      row(item, ctx) {
        return ctx.el(
          "div",
          { class: "stack-tight" },
          ctx.el(
            "div",
            { class: "row-top" },
            ctx.el("span", { class: "row-title", text: item.title || "Untitled" }),
            ctx.el("span", { class: "row-time", text: formatDate(item.published_at) }),
          ),
          item.category
            ? ctx.el("div", { class: "row-meta" }, ctx.el("span", { text: String(item.category) }))
            : null,
          item.summary
            ? ctx.el("div", { class: "row-sub", text: String(item.summary) })
            : null,
        );
      },
    },
    detail: {
      emptyTitle: "Select an update",
      empty: "Choose an update from the list to read its details.",
      async load(item, ctx) {
        const payload = await ctx.api(`/v1/items/${encodeURIComponent(String(item.id))}`);
        return payload || item;
      },
      render(item, ctx) {
        const source = ctx.safeUrl(item.url);
        const published = formatDate(item.published_at);
        return ctx.el(
          "div",
          { class: "stack" },
          ctx.el(
            "div",
            { class: "kicker" },
            ctx.el("span", { text: item.category || "Update" }),
            published ? ctx.el("span", { text: published }) : null,
          ),
          ctx.el("h2", { class: "detail-title", text: item.title || "Untitled" }),
          ctx.el("p", {
            class: "panel-body",
            text: item.summary || "No summary was provided for this item.",
          }),
          item.body
            ? ctx.el("div", { class: "prose" }, ctx.el("p", { text: String(item.body) }))
            : null,
          source
            ? ctx.el(
                "div",
                { class: "actions" },
                ctx.el("a", {
                  class: "action-button",
                  href: source,
                  target: "_blank",
                  rel: "noopener noreferrer",
                  text: "Open source",
                }),
              )
            : null,
        );
      },
    },
  },
};

export default updatesModule;
