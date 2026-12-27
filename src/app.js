import { filterStations, sortStations, stations } from "./data.js";
import {
  compareLabel, filterLabels, renderActiveFilters, renderCard, renderCompareBar,
  renderComparison, renderDetail
} from "./render.js";

const referralKey = /^(?:ref|referral|refer|referrer|aff|affiliate|invite|invitation|promo|promotion|coupon|discount|rebate)(?:id|code)?$/i;
const referralText = /邀请码|邀请链接|返利|优惠码|返佣|折扣码/;

function hasReferralParams(params) {
  for (const key of params.keys()) {
    const normalized = key.normalize("NFKC").replace(/[-_\s]/g, "");
    if (referralKey.test(normalized) || referralText.test(normalized)) return true;
  }
  return false;
}

function hasReferralHash(hash) {
  const fragment = hash.slice(1);
  const queryStart = fragment.indexOf("?");
  // Accept plain anchors, but check both #ref=... and #/register?ref=...
  if (queryStart === -1 && !fragment.includes("=")) return false;
  return hasReferralParams(new URLSearchParams(fragment.slice(queryStart + 1)));
}

function validHostname(host) {
  // URL already validates bracketed IPv6 and converts international domains to ASCII.
  if (host.startsWith("[")) return true;
  const domain = host.replace(/\.$/, "");
  return domain.length <= 253 && domain.split(".").every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

// An empty string means the submission passed all local checks.
export function validateStationSubmission({ name, url, note = "" }) {
  const length = typeof name === "string" ? [...name.trim()].length : 0;
  if (length < 2 || length > 60) return "站点名称需为 2～60 个字符。";
  if (typeof note !== "string" || note.length > 1000) return "补充说明不能超过 1000 个字符。";
  const invalidUrl = "请填写有效的 HTTP 或 HTTPS 官方网址。";
  if (typeof url !== "string" || url.length > 2048 || /[\x00-\x1f\x7f]/.test(url)
      || !/^https?:\/\/[^/\\\s]/i.test(url.trim())) return invalidUrl;
  let site, pathname;
  try {
    site = new URL(url);
    pathname = decodeURIComponent(site.pathname);
  } catch {
    return invalidUrl;
  }
  if (!["http:", "https:"].includes(site.protocol) || site.username || site.password || !validHostname(site.hostname)) {
    return invalidUrl;
  }
  const text = [name, note].join(" ").normalize("NFKC").replace(/\s/g, "");
  if (referralText.test(text) || hasReferralParams(site.searchParams) || hasReferralHash(site.hash)
      || pathname.split("/").some(segment => referralKey.test(segment))) {
    return "请移除邀请码、返利、返佣链接或优惠码。";
  }
  return "";
}

let toastTimer;

export function initApp(root = globalThis.document) {
  if (!root) return;
  const ids = [
    "search", "stationGrid", "resultCount", "sort", "activeFilters", "emptyState",
    "compareBar", "compareNames", "compareCount", "openCompare", "clearCompare",
    "detailDialog", "detailContent", "compareDialog", "compareContent",
    "submitStation", "submitDialog", "submitForm", "submitError", "toast", "stations",
    ...Object.keys(filterLabels)
  ];
  const dom = Object.fromEntries(ids.map(id => [id, root.querySelector(`#${id}`)]));
  if (ids.some(id => !dom[id])) return;
  const compare = new Set();
  const selected = () => stations.filter(station => compare.has(station.id));

  const stats = {
    stations: stations.length,
    models: new Set(stations.flatMap(station => station.modelDetails.map(model => model.name))).size,
    available: stations.filter(station => station.available).length,
    invoice: stations.filter(station => station.invoice).length
  };
  for (const element of root.querySelectorAll("[data-stat]")) {
    element.textContent = stats[element.dataset.stat];
  }

  function render() {
    const filters = {
      query: dom.search.value,
      models: [...root.querySelectorAll(".filters input[name=model]:checked")].map(input => input.value)
    };
    for (const key of Object.keys(filterLabels)) filters[key] = dom[key].checked;
    const results = sortStations(filterStations(stations, filters), dom.sort.value);
    dom.stationGrid.innerHTML = results.map(station => renderCard(station, compare.has(station.id))).join("");
    dom.resultCount.textContent = `${results.length} 个结果`;
    dom.emptyState.hidden = results.length > 0;
    dom.activeFilters.innerHTML = renderActiveFilters(filters);
  }

  function showToast(message) {
    clearTimeout(toastTimer);
    dom.toast.textContent = message;
    dom.toast.classList.add("show");
    toastTimer = setTimeout(() => {
      dom.toast.classList.remove("show");
      dom.toast.textContent = "";
    }, 2600);
  }

  function updateCompare() {
    dom.compareBar.inert = compare.size === 0;
    dom.compareBar.classList.toggle("show", compare.size > 0);
    dom.compareCount.textContent = compare.size;
    dom.compareNames.innerHTML = renderCompareBar(selected());
    for (const button of root.querySelectorAll("[data-compare]")) {
      const pressed = compare.has(button.dataset.compare);
      button.setAttribute("aria-pressed", String(pressed));
      button.textContent = compareLabel(pressed);
    }
  }

  function toggleCompare(id) {
    if (!stations.some(station => station.id === id)) return;
    if (compare.has(id)) compare.delete(id);
    else if (compare.size < 4) compare.add(id);
    else return showToast("一次最多比较 4 个中转站");
    updateCompare();
  }

  function showDetail(id) {
    const station = stations.find(item => item.id === id);
    if (!station) return;
    dom.detailContent.innerHTML = renderDetail(station);
    dom.detailDialog.showModal();
    dom.detailDialog.scrollTop = 0;
  }

  dom.search.addEventListener("input", render);
  root.addEventListener("change", event => {
    if (event.target.matches(".filters input, #sort")) render();
  });
  root.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    const data = button.dataset;
    if ("compare" in data) toggleCompare(data.compare);
    if ("detail" in data) showDetail(data.detail);
    if ("remove" in data) {
      compare.delete(data.remove);
      updateCompare();
    }
    if ("close" in data) button.closest("dialog").close();
    if ("query" in data) {
      dom.search.value = data.query;
      render();
      dom.stations.scrollIntoView();
    }
    if ("clearFilters" in data) {
      dom.search.value = "";
      dom.sort.value = "recommended";
      for (const input of root.querySelectorAll(".filters input")) input.checked = false;
      render();
    }
  });

  dom.clearCompare.addEventListener("click", () => {
    compare.clear();
    updateCompare();
  });
  dom.openCompare.addEventListener("click", () => {
    if (compare.size < 2) return showToast("请至少选择 2 个中转站");
    dom.compareContent.innerHTML = renderComparison(selected());
    dom.compareDialog.showModal();
    dom.compareDialog.scrollTop = 0;
  });
  dom.submitStation.addEventListener("click", () => dom.submitDialog.showModal());
  dom.submitForm.addEventListener("submit", event => {
    event.preventDefault();
    const { name, url, note } = dom.submitForm.elements;
    const error = validateStationSubmission({ name: name.value, url: url.value, note: note.value });
    dom.submitError.textContent = error;
    if (error) return;
    dom.submitDialog.close();
    dom.submitForm.reset();
    showToast("校验通过。演示模式下不会发送或保存信息。");
  });
  root.addEventListener("keydown", event => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || root.querySelector("dialog[open]")) return;
    event.preventDefault();
    dom.search.focus();
    dom.search.select();
  });
  for (const dialog of root.querySelectorAll("dialog")) {
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
    });
  }
  render();
}

if (typeof document !== "undefined") initApp();
