import { colorFor } from "../colors.js";
import { statusBadges } from "./badges.js";
import { isStandardKb, kbTypeLabel } from "../kb-types.js";

export function renderOverview(state, { icons, fmtNumber }) {
  const kbs = state.kbs.filter((kb) => matches(kb, state));
  const totalSources = state.kbs.reduce((sum, kb) => sum + countsOf(kb).sources, 0);
  const totalKnowledge = state.kbs.reduce((sum, kb) => sum + countsOf(kb).knowledge, 0);
  const totalMaintenance = state.kbs.reduce((sum, kb) => sum + countsOf(kb).maintenance, 0);
  const totalPages = state.kbs.reduce((sum, kb) => sum + (kb.pages ?? 0), 0);
  const totalPagesText = totalPages > 0 ? compact(totalPages) : "—";
  const totalChars = state.kbs.reduce((sum, kb) => sum + (kb.chars ?? 0), 0);
  const empty = state.kbs.filter((kb) => kb.docs.total === 0 || (kb.docs.ready + kb.docs.importing + kb.docs.failed) === 0).length;
  const hasStandard = state.kbs.some((kb) => isStandardKb(kb));
  return `
    <section class="overview">
      <div class="overview-head">
        <div>
          <h1>知识库</h1>
          <p class="muted">${fmtNumber(state.kbs.length)} 个库 · ${fmtNumber(totalSources)} 篇原文 · ${fmtNumber(totalKnowledge)} 篇知识页 · ${fmtNumber(totalMaintenance)} 篇维护页 · ${totalPagesText} 页 · ${compact(totalChars)} 字</p>
          ${rootLine(state)}
        </div>
        <div class="head-actions">
          ${hasStandard ? `<button class="btn" data-action="std-open">标准更新</button>` : ""}
          <button class="btn" data-action="upload">上传资料</button>
          <button class="btn" data-action="import-package">导入知识库包</button>
          <button class="btn" data-action="merge-kb">合并库</button>
          <button class="btn" data-action="export-kb">导出知识库</button>
        </div>
        <div class="filters">
          <div class="segmented">
            ${["all", "active", "empty"].map((value) => `
              <button class="seg ${state.filter === value ? "active" : ""}" data-filter="status" data-value="${value}">
                ${value === "all" ? "全部" : value === "active" ? "有内容" : `空库 ${empty}`}
              </button>`).join("")}
          </div>
          <label class="search">
            ${icons.search}
            <input data-filter="query" value="${escapeAttr(state.query)}" placeholder="搜索名称、简介或标签" />
          </label>
        </div>
      </div>
      ${state.kbs.length === 0 ? emptyState(icons) : kbs.length === 0 ? `<div class="state">没有匹配的知识库</div>` : `
        <div class="cards">
          ${kbs.map((kb) => card(kb, { icons, fmtNumber })).join("")}
        </div>`}
    </section>
  `;
}

/**
 * 只读展示当前知识库根目录：让用户确认 kbRoot 配置生效，路径长也照实显示。
 * 服务信息还没取到（或 /status 失败）时不占位。
 */
function rootLine(state) {
  const root = String(state.server?.kbRoot ?? "").trim();
  if (root === "") return "";
  return `<p class="muted root-line">知识库根目录 <code class="root-path" title="由插件配置 kbRoot 决定；修改方法见 README「指定知识库目录」">${escapeHtml(root)}</code></p>`;
}

function matches(kb, state) {
  const query = state.query.trim().toLowerCase();
  if (query !== "") {
    const haystack = [kb.name, kb.kbType, kb.description, ...(kb.tags ?? [])].join(" ").toLowerCase();
    if (!haystack.includes(query)) return false;
  }
  const live = kb.docs.ready + kb.docs.importing + kb.docs.failed;
  if (state.filter === "active") return live > 0;
  if (state.filter === "empty") return live === 0;
  return true;
}

/** 原文 / 知识页 / 维护页计数：新接口给分项；旧接口只给 notes 时仍可降级显示。 */
function countsOf(kb) {
  const notes = Math.max(0, Number(kb?.docs?.notes) || 0);
  const live = (Number(kb?.docs?.ready) || 0) + (Number(kb?.docs?.importing) || 0) + (Number(kb?.docs?.failed) || 0);
  const knowledge = Number.isFinite(Number(kb?.docs?.knowledge)) ? Number(kb.docs.knowledge) : notes;
  const maintenance = Number.isFinite(Number(kb?.docs?.maintenance)) ? Number(kb.docs.maintenance) : 0;
  const sources = Number.isFinite(Number(kb?.docs?.sources)) ? Number(kb.docs.sources) : Math.max(0, live - notes);
  return { sources, knowledge, maintenance };
}

function card(kb, { icons, fmtNumber }) {
  const counts = countsOf(kb);
  return `
    <article class="card" data-action="open-kb" data-name="${escapeAttr(kb.name)}" tabindex="0">
      <div class="card-top">
        <span class="dot" style="--dot:${colorFor(kb.name)}"></span>
        <h2>${escapeHtml(kb.name)}</h2>
        <span class="badge kb-type-badge" title="知识库类型">${escapeHtml(kbTypeLabel(kb))}</span>
        ${kb.status === "empty" ? `<span class="badge">空库</span>` : ""}
        ${statusBadges(kb)}
        ${qualityBadge(kb)}
        ${kb.readOnly ? `<span class="badge warn">只读</span>` : ""}
        ${kb.mergedInto ? `<span class="badge">已合并至 ${escapeHtml(kb.mergedInto)}</span>` : ""}
        <span class="card-more">${icons.chevron}</span>
      </div>
      <p class="desc">${kb.description ? escapeHtml(kb.description) : `<span class="muted">未填写简介</span>`}</p>
      ${tagRow(kb.tags)}
      <div class="stats">
        <span><strong>${fmtNumber(counts.sources)}</strong> 原文</span>
        <span><strong>${fmtNumber(counts.knowledge)}</strong> 知识页</span>
        <span><strong>${fmtNumber(counts.maintenance)}</strong> 维护页</span>
        <span><strong>${Number(kb.pages) > 0 ? compact(kb.pages) : "—"}</strong> 页</span>
        <span><strong>${compact(kb.chars)}</strong> 字</span>
      </div>
      <div class="composition">
        ${trustBar(kb.trust)}
      </div>
      <div class="card-foot muted">
        <span>${kb.updatedAt ? `更新 ${formatDate(kb.updatedAt)}` : "尚未更新"}</span>
      </div>
    </article>
  `;
}

/** 质量徽标（总览卡片）：只展示机械问题计数，点击卡片仍进库详情。 */
function qualityBadge(kb) {
  const quality = kb?.quality ?? {};
  const total = (Number(quality.corruptedDocs) || 0)
    + (Number(quality.contentIncomplete) || 0)
    + (Number(quality.summaryNoise) || 0)
    + (Number(quality.unlabeled) || 0);
  if (total <= 0) return "";
  return `<span class="badge warn" title="质量队列：坏页 ${Number(quality.corruptedDocs) || 0} · 不完整 ${Number(quality.contentIncomplete) || 0} · 摘要噪声 ${Number(quality.summaryNoise) || 0} · 未编目 ${Number(quality.unlabeled) || 0}">质量 ${total}</span>`;
}

const TRUST_COLORS = { high: "#22c55e", medium: "#f5a524", low: "#f05252", unknown: "#6b9fff" };
const TRUST_LABELS = { high: "高", medium: "中", low: "低", unknown: "未知" };
const TRUST_LEVELS = ["high", "medium", "low", "unknown"];

/** 标签行：放在简介下、统计上方（比原来挤在卡片底部更显眼）。 */
function tagRow(tags = []) {
  const list = (Array.isArray(tags) ? tags : [])
    .map((tag) => String(tag ?? "").trim())
    .filter(Boolean);
  const shown = list.slice(0, 3);
  const rest = list.length - shown.length;
  return `<div class="tag-row">${shown.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}${rest > 0 ? `<span class="tag-more" title="${escapeAttr(list.join("、"))}">+${rest}</span>` : ""}</div>`;
}

/** 可信度构成条：绿/黄/红/灰四档，title 列出全部四项（含 0）。 */
function trustBar(trust = {}) {
  const entries = TRUST_LEVELS.map((level) => [level, Math.max(0, Number(trust[level]) || 0)]);
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  if (total === 0) {
    return `<div class="bar empty" role="img" aria-label="暂无可信度" title="暂无可信度"><i></i></div>`;
  }
  const title = `可信度：${entries.map(([level, value]) => `${TRUST_LABELS[level]} ${value}`).join(" · ")}`;
  return `<div class="bar" role="img" title="${escapeAttr(title)}" aria-label="${escapeAttr(title)}">${entries
    .filter(([, value]) => value > 0)
    .map(([level, value]) => `<i style="width:${(value / total) * 100}%;background:${TRUST_COLORS[level]}"></i>`)
    .join("")}</div>`;
}

function emptyState(icons) {
  return `
    <div class="empty-card">
      <div class="empty-icon">${icons.database}</div>
      <h2>还没有知识库</h2>
      <p class="muted">新建一个库，或从已有资料开始整理。</p>
      <button class="btn primary" data-action="create-kb">${icons.plus}<span>新建知识库</span></button>
    </div>
  `;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getMonth() + 1}-${String(date.getDate()).padStart(2, "0")}`;
}

function compact(value) {
  const number = Number(value) || 0;
  if (number >= 100000000) return `${(number / 100000000).toFixed(2)} 亿`;
  if (number >= 10000) return `${(number / 10000).toFixed(1)} 万`;
  return new Intl.NumberFormat("zh-CN").format(number);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#96;");
}
