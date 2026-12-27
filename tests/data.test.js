import test from "node:test";
import assert from "node:assert/strict";
import { filterStations, sortStations, stations } from "../src/data.js";

const ids = items => items.map(item => item.id);

test("station IDs, flags, accents and payment policies are consistent", () => {
  assert.equal(new Set(ids(stations)).size, stations.length);
  for (const station of stations) {
    assert.match(station.id, /^[a-z0-9-]+$/);
    assert.ok(["lime", "violet", "orange", "cyan", "pink", "blue"].includes(station.accent));
    for (const key of ["claimed", "verified", "available", "invoice", "specialInvoice", "corporate", "contract"]) {
      assert.equal(typeof station[key], "boolean", station.id + "." + key);
    }
    if (station.specialInvoice) assert.ok(station.invoice);
    assert.equal(station.corporate, station.payment.includes("对公转账"));
  }
});

test("every advertised family has rates and each minimum matches the quoted model", () => {
  for (const { id, modelDetails, models, minPrice, priceModel } of stations) {
    assert.ok(modelDetails.length > 0);
    assert.equal(new Set(models).size, models.length);
    assert.deepEqual(new Set(modelDetails.map(model => model.name.split(/[ -]/)[0])), new Set(models), id);
    for (const model of modelDetails) {
      assert.ok(model.alias.trim());
      assert.ok([model.input, model.output].every(value => Number.isFinite(value) && value >= 0));
    }
    assert.equal(minPrice, Math.min(...modelDetails.map(model => model.input)), id);
    assert.ok(modelDetails.some(model => model.name === priceModel && model.input === minPrice), id);
  }
});

test("search normalizes width, whitespace, case and model aliases", () => {
  const search = query => ids(filterStations(stations, { query }));
  assert.deepEqual(search("浮岛"), ["island"]);
  assert.deepEqual(search("　Ｃｌａｕｄｅ  \t SONNET　４ "), ["northstar", "matrix", "aurora", "harbor"]);
  assert.deepEqual(search("DEEPSEEK-chat"), ["matrix", "island", "aurora", "pixel"]);
  assert.deepEqual(search("小额充值"), ["matrix"]);
  assert.deepEqual(search("missing"), []);
});

test("invalid inputs and missing filters are safe", () => {
  for (const value of [null, undefined, "bad", 42, {}]) {
    assert.deepEqual(filterStations(value), []);
    assert.deepEqual(sortStations(value), []);
    assert.deepEqual(filterStations(stations, value), stations);
    assert.deepEqual(filterStations(stations, { query: 45, models: value }), stations);
  }
});

test("enterprise and status flags combine with case-insensitive model intersections", () => {
  assert.deepEqual(ids(filterStations(stations, {
    invoice: true, specialInvoice: true, corporate: true, contract: true, available: true, claimed: true
  })), ["northstar", "aurora", "harbor"]);
  assert.deepEqual(ids(filterStations(stations, { models: ["CLAUDE", "gemini", "deepSeek"] })), ["aurora"]);
  assert.deepEqual(ids(filterStations(stations, { models: ["GPT"], claimed: true, query: "DeepSeek" })), ["matrix", "aurora"]);
  assert.equal(filterStations(stations, { available: true }).length, 5);
});

test("all sorts use the right direction, preserve ties and leave input untouched", () => {
  const original = structuredClone(stations);
  const first = { price: "pixel", uptime: "aurora", latency: "aurora", recommended: "aurora", models: "aurora" };
  for (const [key, id] of Object.entries(first)) {
    assert.equal(sortStations(stations, key)[0].id, id);
  }
  assert.deepEqual(ids(sortStations(stations, "models")), ["aurora", "northstar", "matrix", "island", "harbor", "pixel"]);
  assert.deepEqual(stations, original);
});

test("recommended sorts by uptime within each boolean availability group", () => {
  const items = [
    { id: "a", available: false, uptime: 80 },
    { id: "b", available: undefined, uptime: 50 },
    { id: "c", available: false, uptime: 99 }
  ];
  assert.deepEqual(ids(sortStations(items, "recommended")), ["c", "a", "b"]);
  const mixed = [
    ...items,
    { id: "d", available: 1, uptime: 70 },
    { id: "e", available: true, uptime: 90 }
  ];
  assert.deepEqual(ids(sortStations(mixed, "recommended")), ["e", "d", "c", "a", "b"]);
});

test("unknown and inherited sort keys use availability then uptime", () => {
  const items = [{ available: false, uptime: 100 }, { available: true, uptime: 92 }, { available: true, uptime: 95 }];
  for (const key of [undefined, "__proto__", "constructor", "toString", "unknown", {}]) {
    assert.deepEqual(sortStations(items, key), [items[2], items[1], items[0]]);
  }
});

test("missing and non-finite values are always last and keep their input order", () => {
  const items = [null, 3, undefined, Infinity, 0, NaN, -Infinity, 3].map((value, id) =>
    ({ id, minPrice: value, uptime: value, latency: value, available: !Number.isFinite(value) }));
  for (const key of ["price", "latency", "uptime", "recommended"]) {
    const valid = ["price", "latency"].includes(key) ? [4, 1, 7] : [1, 7, 4];
    assert.deepEqual(ids(sortStations(items, key)), [...valid, 0, 2, 3, 5, 6]);
  }
  assert.deepEqual(ids(sortStations([{ id: 1 }, { id: 2, modelDetails: [] }], "models")), [2, 1]);
});
