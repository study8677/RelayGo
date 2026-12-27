import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { initApp, validateStationSubmission } from "../src/app.js";
import { stations } from "../src/data.js";
import {
  escapeHtml, renderActiveFilters, renderCard, renderCompareBar, renderComparison, renderDetail
} from "../src/render.js";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const css = await readFile(new URL("../styles.css", import.meta.url), "utf8");

test("escapeHtml encodes text and both attribute quote styles", () => {
  assert.equal(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
  assert.equal(escapeHtml(42), "42");
  assert.equal(escapeHtml("北辰 &amp;"), "北辰 &amp;amp;");
});

test("every rendering path escapes markup and attribute values, including numeric fields", () => {
  const dirty = `"><img src=x onerror='bad'>&`;
  const safe = escapeHtml(dirty);
  const station = {
    ...Object.fromEntries(Object.keys(stations[0]).map(key => [key, dirty])),
    models: [dirty], payment: [dirty],
    modelDetails: [{ name: dirty, alias: dirty, input: dirty, output: dirty }]
  };
  const card = renderCard(station);
  const bar = renderCompareBar([station]);
  const detail = renderDetail(station);
  const comparison = renderComparison([station, stations[0]]);
  const chips = renderActiveFilters({ query: dirty, models: [dirty], invoice: true });
  for (const output of [card, bar, detail, comparison, chips]) {
    assert.ok(output.includes(safe));
    assert.doesNotMatch(output, /<img|onerror='|\sstyle\s*=/i);
  }
  assert.ok(card.includes(`data-compare="${safe}"`));
  assert.ok(card.includes(`data-detail="${safe}"`));
  assert.ok(bar.includes(`aria-label="移除 ${safe}"`));
  assert.ok(bar.includes(`data-remove="${safe}"`));
  assert.ok(detail.includes(`<code>${safe}</code>`));
  assert.ok(chips.includes(`搜索「${safe}」`));
  assert.match(chips, /可开发票/);
  assert.match(card, /暂无报价/);
});

test("only known accent classes are emitted, and comparison layout has bounded column counts", () => {
  for (const station of stations) {
    const card = renderCard(station, true);
    assert.ok(card.includes(`class="station-mark ${station.accent}"`));
    assert.match(card, /aria-pressed="true"/);
    assert.ok(card.includes(station.priceModel));
    assert.ok(renderDetail(station).includes(station.name));
  }
  for (const accent of ["lime fake", "__proto__", "constructor", 'cyan" onclick="bad']) {
    const station = { ...stations[0], accent };
    for (const output of [renderCard(station), renderDetail(station)]) {
      assert.match(output, /class="station-mark lime"/);
      assert.ok(!output.includes(accent));
    }
  }
  for (const count of [2, 3, 4]) {
    const output = renderComparison(stations.slice(0, count));
    assert.ok(output.includes(`data-columns="${count}"`));
    assert.match(output, /¥8\.2/);
    assert.match(output, /Gemini 2.5 Pro/);
  }
  assert.equal(renderComparison([stations[0]]), "");
  assert.equal(renderComparison(stations), "");
  assert.match(renderComparison([stations[0], stations.find(s => !s.available)]), /<b>异常<\/b>/);
  assert.match(renderActiveFilters({ query: "  ", models: [] }), /全部站点/);
});

test("HTML, CSS and generated buttons meet navigation, CSP and accessibility requirements", () => {
  const page = html + renderCard(stations[0]) + renderDetail(stations[0])
    + renderCompareBar(stations) + renderComparison(stations.slice(0, 2));
  assert.doesNotMatch(page, /\sstyle\s*=|fonts\.google|fonts\.gstatic/i);
  for (const [, id] of page.matchAll(/(?:href="#|aria-labelledby=")([^"]+)"/g)) {
    assert.ok(page.includes(`id="${id}"`), id);
  }
  for (const [button] of page.matchAll(/<button[^>]*>/g)) assert.match(button, /type="(?:button|submit)"/);
  assert.equal([...html.matchAll(/<dialog [^>]*aria-labelledby=/g)].length, 3);
  assert.match(html, /id="search"[^>]*aria-label="搜索/);
  assert.match(html, /id="compareBar"[^>]* inert/);
  assert.match(html, /id="toast"[^>]*aria-atomic="true"/);
  assert.match(html, /id="submitError" role="alert"/);
  assert.match(html, /aria-current="page"/);
  assert.match(html, /href="#main">跳至主内容/);
  assert.match(html, /id="emptyState".*data-clear-filters/);
  for (const marker of ["theme-color", "color-scheme", "og:title", "og:description", "/favicon.svg"]) {
    assert.ok(html.includes(marker));
  }
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.doesNotMatch(css, /outline: 0|font(?:-size)?: (?:500 )?(?:9|10|11)px/);
});

test("secondary text meets 4.5:1 contrast on the directory, cards and statistics background", () => {
  function luminance(hex) {
    const channels = hex.match(/[\da-f]{2}/gi).map(pair => parseInt(pair, 16) / 255);
    return channels.reduce((sum, c, i) =>
      sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
  }
  const muted = css.match(/--muted: (#[\da-f]{6})/)[1];
  for (const background of ["#ffffff", "#f5f6f1", "#edf0e9"]) {
    assert.ok((luminance(background) + 0.05) / (luminance(muted) + 0.05) >= 4.5);
  }
});

const valid = { name: "站点", url: "https://example.com" };

test("submission accepts ordinary HTTP(S), international domains, IPv6 and trimmed name bounds", () => {
  for (const url of ["http://example.com:8080", "https://例子.测试/path?lang=zh", "HTTPS://[::1]/"]) {
    assert.equal(validateStationSubmission({ name: "  站点 ", url }), "");
  }
  assert.equal(validateStationSubmission({ ...valid, name: "云".repeat(60), note: "a".repeat(1000) }), "");
});

test("submission rejects missing, oversized and malformed values or unsupported schemes", () => {
  for (const name of [null, "", " ", " a ", "云".repeat(61)]) assert.match(validateStationSubmission({ ...valid, name }), /名称/);
  for (const note of [null, "a".repeat(1001)]) assert.match(validateStationSubmission({ ...valid, note }), /说明/);
  for (const url of [
    undefined, "example.com", "javascript:alert(1)", "data:text/html,hello", "file:///x", "vbscript:abc", "ftp://host",
    "https://", "https:///host", "https://bad host", "http://.", "https://a..test", "http://-test.com",
    "https://test_.com", "https://a.test:65536", "https://" + "x".repeat(64) + ".test", "https://x.test/" + "a".repeat(2048)
  ]) assert.match(validateStationSubmission({ ...valid, url }), /网址/);
});

test("submission rejects URL credentials and raw ASCII controls before URL normalization", () => {
  for (const url of [
    "https://user:pass@example.com", "https://user@example.com", "https://:pass@example.com",
    "https://ex\tample.com/path", "https://example.com/\n", "https://example.com/a\rb",
    "https://example.com/\x00", "https://example.com/\x1fpath", "https://example.com/a\x7fb"
  ]) assert.match(validateStationSubmission({ ...valid, url }), /网址/, JSON.stringify(url));
});

test("submission rejects referral parameters in hash routes and direct fragments", () => {
  for (const fragment of ["#/register?aff=1234", "#ref=abc", "#lang=en&%72ef=123", "#/join?lang=zh&Invite_Code=1"]) {
    assert.match(validateStationSubmission({ ...valid, url: valid.url + "/" + fragment }), /返利/, fragment);
  }
});

test("submission rejects referral path segments and decoded Chinese parameter names", () => {
  for (const suffix of [
    "/invite/abc123", "/aff/1234", "/en/Referral", "/%69nvite/abc",
    "/?邀请码=123", "/?lang=zh&" + encodeURIComponent("我的优惠码") + "=123", "/#/join?返佣=123"
  ]) assert.match(validateStationSubmission({ ...valid, url: valid.url + suffix }), /返利/, suffix);
});

test("submission allows ordinary words, anchors and unrelated parameter values", () => {
  for (const suffix of [
    "/docs/reference/traffic", "/staff/invited-users", "/?lang=zh&topic=邀请码", "/docs#ref",
    "/#/preferences?theme=light", "/?reference=123#section=invite"
  ]) assert.equal(validateStationSubmission({ ...valid, url: valid.url + suffix }), "", suffix);
});

test("submission rejects referral keys, encoded or mixed case keys and prohibited copy in either field", () => {
  for (const key of ["ref", "aff", "affiliate_id", "invite", "INVITECODE", "invite-code", "Promo", "coupon", "%72ef", "referral"]) {
    assert.match(validateStationSubmission({ ...valid, url: valid.url + "/?lang=zh&" + key + "=1" }), /返利/);
  }
  for (const keyword of ["邀请码", "返利", "优惠码", "返佣", "邀 请 码"]) {
    for (const field of ["name", "note"]) assert.match(validateStationSubmission({ ...valid, [field]: keyword }), /返利/);
  }
});

// Supply just the browser operations used by initApp. Resolve IDs from the
// actual document so a missing/renamed control also breaks the interaction tests.
function element(dataset = {}) {
  const listeners = new Map();
  const classes = new Set();
  return {
    dataset, value: "", checked: false, open: false, writes: 0,
    classList: {
      add: name => classes.add(name), remove: name => classes.delete(name),
      toggle: (name, show) => show ? classes.add(name) : classes.delete(name)
    },
    get innerHTML() { return this.html; },
    set innerHTML(value) { this.html = value; this.writes++; },
    setAttribute(key, value) { this[key] = value; },
    addEventListener(type, callback) { listeners.set(type, callback); },
    emit(type, options = {}) {
      const event = { target: this, preventDefault() { this.prevented = true; }, ...options };
      listeners.get(type)?.(event);
      return event;
    },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() { this.focused = true; },
    select() { this.selected = true; },
    scrollIntoView() { this.scrolled = true; },
    getBoundingClientRect() { return { left: 20, top: 30, right: 300, bottom: 400 }; }
  };
}

function pageFixture(t) {
  const dom = Object.fromEntries([...html.matchAll(/ id="(\w+)"/g)].map(([, id]) => [id, element()]));
  const dialogs = [dom.detailDialog, dom.compareDialog, dom.submitDialog];
  const buttons = stations.map(station => element({ compare: station.id }));
  const stats = [...html.matchAll(/data-stat="(\w+)"/g)].map(([, stat]) => element({ stat }));
  const model = element();
  model.value = "Claude";
  const root = element();
  root.querySelector = selector => selector === "dialog[open]" ? dialogs.find(d => d.open) : dom[selector.slice(1)];
  root.querySelectorAll = selector => ({
    "dialog": dialogs, "[data-stat]": stats, "[data-compare]": buttons,
    ".filters input": [dom.invoice, model], ".filters input[name=model]:checked": model.checked ? [model] : []
  })[selector];
  function click(data, dialog) {
    const target = { dataset: data, closest: selector => selector === "button" ? target : dialog };
    root.emit("click", { target });
  }
  let expire;
  t.mock.method(globalThis, "setTimeout", callback => { expire = callback; });
  initApp(root);
  return { dom, root, click, buttons, stats, model, expire: () => expire() };
}

test("import and initialization tolerate absent documents and missing nodes", () => {
  assert.doesNotThrow(() => initApp());
  assert.doesNotThrow(() => initApp({ querySelector: () => null }));
});

test("input and change render only their own controls, and clearing resets all filters and sort", t => {
  const { dom, root, click, model, stats } = pageFixture(t);
  assert.deepEqual(stats.map(item => item.textContent), [6, 4, 5, 4]);
  const grid = dom.stationGrid;
  assert.equal(grid.writes, 1);
  model.checked = dom.invoice.checked = true;
  model.emit("input");
  dom.sort.emit("input");
  root.emit("change", { target: { matches: () => false } });
  assert.equal(grid.writes, 1);
  dom.sort.value = "price";
  root.emit("change", { target: { matches: selector => selector === ".filters input, #sort" } });
  assert.equal(grid.writes, 2);
  assert.equal(dom.resultCount.textContent, "4 个结果");
  dom.search.value = "未匹配";
  dom.search.emit("input");
  assert.equal(grid.writes, 3);
  assert.equal(dom.emptyState.hidden, false);
  assert.match(dom.activeFilters.innerHTML, /未匹配/);
  click({ clearFilters: "" });
  assert.equal(dom.search.value, "");
  assert.equal(dom.sort.value, "recommended");
  assert.ok(!model.checked && !dom.invoice.checked && dom.emptyState.hidden);
  assert.match(dom.activeFilters.innerHTML, /全部站点/);
  click({ query: "DeepSeek" });
  assert.ok(dom.stations.scrolled);
  assert.equal(dom.resultCount.textContent, "4 个结果");
  root.emit("click", { target: { closest: () => null } });
});

test("comparison rejects unknown IDs and enforces 2–4 without replacing grid buttons", t => {
  const { dom, click, buttons, expire } = pageFixture(t);
  click({ compare: "missing" });
  click(buttons[0].dataset);
  assert.equal(dom.compareCount.textContent, 1);
  assert.equal(buttons[0]["aria-pressed"], "true");
  assert.equal(dom.compareBar.inert, false);
  dom.openCompare.emit("click");
  assert.equal(dom.compareDialog.open, false);
  assert.match(dom.toast.textContent, /至少/);
  for (const button of buttons.slice(1, 5)) click(button.dataset);
  assert.equal(dom.compareCount.textContent, 4);
  assert.equal(buttons[4]["aria-pressed"], "false");
  assert.match(dom.toast.textContent, /最多/);
  expire();
  assert.equal(dom.toast.textContent, "");
  dom.openCompare.emit("click");
  assert.ok(dom.compareDialog.open);
  assert.match(dom.compareContent.innerHTML, /data-columns="4"/);
  click({ close: "" }, dom.compareDialog);
  click({ remove: stations[0].id });
  click(buttons[1].dataset);
  assert.equal(dom.compareCount.textContent, 2);
  assert.equal(dom.stationGrid.writes, 1);
  assert.equal(buttons[0]["aria-pressed"], "false");
  dom.clearCompare.emit("click");
  assert.equal(dom.compareBar.inert, true);
  assert.equal(dom.compareNames.innerHTML, "");
});

test("detail, shortcut and backdrop handling respect the active dialog and its padding", t => {
  const { dom, root, click } = pageFixture(t);
  const dialog = dom.detailDialog;
  click({ detail: "unknown" });
  assert.ok(!dialog.open);
  dialog.scrollTop = 120;
  click({ detail: stations[0].id });
  assert.equal(dialog.scrollTop, 0);
  assert.ok(dialog.open);
  assert.ok(!root.emit("keydown", { ctrlKey: true, key: "K" }).prevented);
  dialog.emit("click", { target: dom.detailContent });
  dialog.emit("click", { clientX: 21, clientY: 31 });
  assert.ok(dialog.open);
  dialog.emit("click", { clientX: 40, clientY: 401 });
  assert.ok(!dialog.open);
  assert.ok(!root.emit("keydown", { key: "K" }).prevented);
  assert.ok(!root.emit("keydown", { metaKey: true, key: "a" }).prevented);
  assert.ok(root.emit("keydown", { metaKey: true, key: "K" }).prevented);
  assert.ok(root.emit("keydown", { ctrlKey: true, key: "k" }).prevented);
  assert.ok(dom.search.focused && dom.search.selected);
});

test("invalid submissions stay open and preserve fields, valid submissions reset and close", t => {
  const { dom, expire } = pageFixture(t);
  const form = dom.submitForm;
  form.elements = { name: { value: valid.name }, url: { value: "javascript:bad" }, note: { value: "说明" } };
  form.reset = () => { form.didReset = true; };
  dom.submitStation.emit("click");
  assert.ok(form.emit("submit").prevented);
  assert.match(dom.submitError.textContent, /网址/);
  assert.ok(dom.submitDialog.open && !form.didReset);
  assert.equal(form.elements.note.value, "说明");
  form.elements.url.value = valid.url;
  form.emit("submit");
  assert.ok(!dom.submitDialog.open && form.didReset);
  assert.equal(dom.submitError.textContent, "");
  assert.match(dom.toast.textContent, /校验通过/);
  expire();
});
