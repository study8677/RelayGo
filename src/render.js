const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const accents = new Set(["lime", "violet", "orange", "cyan", "pink", "blue"]);

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => entities[char]);
}

function mark(station) {
  const accent = accents.has(station.accent) ? station.accent : "lime";
  return `<div class="station-mark ${accent}" aria-hidden="true">${escapeHtml(station.mark)}</div>`;
}

function status(station) {
  return `<span class="status ${station.available ? "online" : "offline"}"><i></i>${station.available ? "运行正常" : "服务异常"}</span>`;
}

function price(station) {
  return Number.isFinite(station.minPrice) ? `¥${station.minPrice.toFixed(1)}` : "暂无报价";
}

export function compareLabel(selected) {
  return selected ? "✓ 已加入对比" : "+ 加入对比";
}

export function renderCard(station, selected = false) {
  const id = escapeHtml(station.id);
  const services = [["发票", station.invoice], ["专票", station.specialInvoice], ["对公", station.corporate]];
  return `<article class="station-card">
    <div class="card-top">
      <div class="station-identity">${mark(station)}
        <div><h3>${escapeHtml(station.name)}</h3>
          <p>${station.claimed ? '<span class="verified">◆ 已认领</span>' : '<span class="unclaimed">○ 未认领</span>'}</p>
        </div>
      </div>
      ${status(station)}
    </div>
    <p class="station-description">${escapeHtml(station.description)}</p>
    <div class="model-tags">${station.models.map(model => `<span>${escapeHtml(model)}</span>`).join("")}</div>
    <div class="metrics">
      <div><span>最低参考价</span><strong>${price(station)}</strong><small>每百万输入 Token</small><small>${escapeHtml(station.priceModel)}</small></div>
      <div><span>近 30 天可用率</span><strong>${escapeHtml(station.uptime)}%</strong><small>${escapeHtml(station.latency)}ms 首字延迟</small><small>${escapeHtml(station.risk)}</small></div>
    </div>
    <div class="service-row">
      ${services.map(([label, available]) => `<span class="${available ? "yes" : "no"}">${available ? "✓" : "×"} ${label}</span>`).join("")}
      <span>${escapeHtml(station.updated)}</span>
    </div>
    <div class="payment">${escapeHtml(station.payment.join(" · "))}</div>
    <div class="card-actions">
      <button type="button" class="compare-toggle" aria-pressed="${Boolean(selected)}" data-compare="${id}">${compareLabel(selected)}</button>
      <button type="button" class="detail-button" data-detail="${id}">查看详情 <span aria-hidden="true">→</span></button>
    </div>
  </article>`;
}

export function renderDetail(station) {
  const services = [
    ["支付方式", station.payment.join(" · ")], ["最低充值", `¥${station.minRecharge}`],
    ["退款政策", station.refund], ["发票类型", station.invoiceType],
    ["开票主体", station.invoiceEntity], ["开票周期", station.invoiceCycle]
  ];
  return `<div class="detail-hero">${mark(station)}
      <div><span>STATION PROFILE</span><h2 id="detailTitle">${escapeHtml(station.name)}</h2><p>${escapeHtml(station.description)}</p></div>
    </div>
    <div class="detail-badges">${status(station)}<span>${escapeHtml(station.risk)}</span><span>${station.claimed ? "已认领" : "未认领"}</span></div>
    <section class="detail-section">
      <div class="detail-section-title"><span>01</span><h3>模型与费率</h3><small>人民币 / 百万 Token</small></div>
      <div class="model-table">
        <div class="table-row table-head"><span>模型</span><span>站内别名</span><span>输入</span><span>输出</span></div>
        ${station.modelDetails.map(model => `<div class="table-row">
          <strong>${escapeHtml(model.name)}</strong><code>${escapeHtml(model.alias)}</code>
          <b>¥${escapeHtml(model.input)}</b><b>¥${escapeHtml(model.output)}</b>
        </div>`).join("")}
      </div>
    </section>
    <section class="detail-section">
      <div class="detail-section-title"><span>02</span><h3>支付与企业服务</h3></div>
      <div class="detail-grid">${services.map(([label, value]) => `<div><small>${label}</small><strong>${escapeHtml(value)}</strong></div>`).join("")}</div>
    </section>
    <div class="source-note"><span>数据来源</span><strong>${escapeHtml(station.source)}</strong><small>更新于 ${escapeHtml(station.updated)} · 请以站点实际账单和服务条款为准</small></div>`;
}

export function renderCompareBar(selected) {
  return selected.map(station => `<span>${escapeHtml(station.name)}<button type="button" data-remove="${escapeHtml(station.id)}" aria-label="移除 ${escapeHtml(station.name)}">×</button></span>`).join("");
}

export function renderComparison(selected) {
  if (selected.length < 2 || selected.length > 4) return "";
  const rows = [
    ["运行状态", s => s.available ? "正常" : "异常"],
    ["模型", s => s.models.join(" · ")],
    ["最低参考价", price], ["参考模型", s => s.priceModel],
    ["30 天可用率", s => `${s.uptime}%`], ["首字延迟", s => `${s.latency}ms`],
    ["最低充值", s => `¥${s.minRecharge}`], ["支付方式", s => s.payment.join(" · ")],
    ["开发票", s => s.invoice ? "支持" : "不支持"], ["增值税专票", s => s.specialInvoice ? "支持" : "不支持"],
    ["对公转账", s => s.corporate ? "支持" : "不支持"], ["签订合同", s => s.contract ? "支持" : "不支持"],
    ["开票周期", s => s.invoiceCycle], ["风险", s => s.risk], ["更新时间", s => s.updated]
  ];
  return `<div class="dialog-heading"><span>COMPARE</span><h2 id="compareTitle">中转站横向对比</h2><p>最低参考价按每百万输入 Token 计价，币种为人民币。</p></div>
    <div class="comparison" data-columns="${selected.length}">
      <div class="comparison-head"><span>对比项目</span>${selected.map(s => `<strong>${escapeHtml(s.name)}</strong>`).join("")}</div>
      ${rows.map(([label, value]) => `<div class="comparison-row"><span>${label}</span>${selected.map(s => `<b>${escapeHtml(value(s))}</b>`).join("")}</div>`).join("")}
    </div>
    <p class="comparison-note">数据更新周期不同，使用前请前往站点确认最新价格和条款。</p>`;
}

export const filterLabels = {
  invoice: "可开发票", specialInvoice: "支持专票", corporate: "对公转账",
  contract: "可签合同", available: "当前可用", claimed: "已认领"
};

export function renderActiveFilters(filters) {
  const names = [...filters.models];
  if (filters.query.trim()) names.unshift(`搜索「${filters.query.trim()}」`);
  for (const [key, label] of Object.entries(filterLabels)) {
    if (filters[key]) names.push(label);
  }
  return names.length ? names.map(name => `<span>${escapeHtml(name)}</span>`).join("") : "<em>全部站点</em>";
}
