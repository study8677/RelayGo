import test from "node:test";
import assert from "node:assert/strict";
import { activeFilterLabels, filterStations, sortStations, stations } from "../src/data.js";

const empty = { query: "", models: [], invoice: false, specialInvoice: false, corporate: false, contract: false, available: false, claimed: false };

test("search matches station and model names", () => {
  assert.equal(filterStations(stations, { ...empty, query: "浮岛" }).length, 1);
  assert.ok(filterStations(stations, { ...empty, query: "DeepSeek" }).length >= 3);
});

test("combined enterprise filters are applied", () => {
  const results = filterStations(stations, { ...empty, invoice: true, specialInvoice: true, corporate: true, contract: true });
  assert.ok(results.length > 0);
  assert.ok(results.every((station) => station.invoice && station.specialInvoice && station.corporate && station.contract));
});

test("model filters use intersection semantics", () => {
  const results = filterStations(stations, { ...empty, models: ["Claude", "Gemini"] });
  assert.ok(results.every((station) => station.models.includes("Claude") && station.models.includes("Gemini")));
});

test("sort supports price, uptime and latency", () => {
  assert.equal(sortStations(stations, "price")[0].id, "island");
  assert.equal(sortStations(stations, "uptime")[0].id, "aurora");
  assert.equal(sortStations(stations, "latency")[0].id, "aurora");
});

test("active filter summary includes the search term", () => {
  // Search only: one match, the summary names the search term.
  const searchOnly = { ...empty, query: "北辰 API" };
  assert.equal(filterStations(stations, searchOnly).length, 1);
  assert.deepEqual(activeFilterLabels(searchOnly), ["搜索：北辰 API"]);

  // Search plus another filter: both labels stay visible.
  const combined = { ...searchOnly, models: ["Claude"], invoice: true };
  assert.deepEqual(activeFilterLabels(combined), ["搜索：北辰 API", "Claude", "可开发票"]);

  // No results: the search term is still an active condition.
  const noMatch = { ...empty, query: "没有这个站点" };
  assert.equal(filterStations(stations, noMatch).length, 0);
  assert.deepEqual(activeFilterLabels(noMatch), ["搜索：没有这个站点"]);

  // Clearing the search removes it; with no other filter the summary is empty ("全部站点").
  assert.deepEqual(activeFilterLabels({ ...empty, query: "   " }), []);
  assert.deepEqual(activeFilterLabels(empty), []);
});
