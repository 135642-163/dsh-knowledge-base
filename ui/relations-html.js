/**
 * 原文↔知识页的显式引用关系 HTML 片段。
 * 点击统一用 [data-related-open]（document 级委托，弹窗内也能用）；
 * 数据属性：data-related-kb / data-related-id / data-related-page。
 */

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
}
const escapeAttr = escapeHtml;

/** 页码压缩：1,2,3,4,5 -> "1–5"；1,4,5 -> "1、4–5"。 */
export function pageRanges(pages) {
  const nums = [...new Set((Array.isArray(pages) ? pages : [])
    .map((page) => Math.round(Number(page) || 0)).filter((page) => page > 0))]
    .sort((a, b) => a - b);
  const parts = [];
  for (let i = 0; i < nums.length; i += 1) {
    let j = i;
    while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j += 1;
    if (j - i >= 2) parts.push(`${nums[i]}–${nums[j]}`);
    else for (let k = i; k <= j; k += 1) parts.push(String(nums[k]));
    i = j;
  }
  return parts.join("、");
}

export function pageText(pages) {
  const text = pageRanges(pages);
  return text === "" ? "" : `第 ${text} 页`;
}

function pageButtonsHtml(source, kb, limitPages = 8) {
  const pages = Array.isArray(source.pages) ? source.pages : [];
  if (pages.length === 0) return "";
  // 来源块里逐页可点：最多列 8 个页锚点，更多时只保留第一页和页码文字。
  if (pages.length > limitPages) {
    return `<button type="button" class="link relation-page" data-related-open data-related-kb="${escapeAttr(kb)}" data-related-id="${escapeAttr(source.id)}" data-related-page="${escapeAttr(pages[0])}" title="打开原文第一处引用页">${escapeHtml(pageText(pages))}</button>`;
  }
  return `<span class="relation-pages">（${pages.map((page) => `<button type="button" class="link relation-page" data-related-open data-related-kb="${escapeAttr(kb)}" data-related-id="${escapeAttr(source.id)}" data-related-page="${escapeAttr(page)}" aria-label="打开《${escapeAttr(source.title)}》第 ${escapeAttr(page)} 页">${escapeHtml(page)}</button>`).join("、")} 页）</span>`;
}

/**
 * 知识页的来源原文链接。默认整行标题可点（取第一处引用页），可选把页码也做成按钮。
 * 返回 "" 表示没有来源。
 */
export function sourceDocsLinks(doc, kb, { limit = Infinity, pageButtons = false } = {}) {
  const sourceDocs = Array.isArray(doc?.sourceDocs) ? doc.sourceDocs : [];
  if (sourceDocs.length === 0) return "";
  const shown = sourceDocs.slice(0, Math.max(0, limit));
  return shown.map((source) => {
    const first = Array.isArray(source.pages) ? source.pages[0] : null;
    const page = first ? ` data-related-page="${escapeAttr(first)}"` : "";
    const tip = `打开原文：${source.title}${source.pages?.length ? `（${pageText(source.pages)}）` : ""}`;
    return `<span class="relation-source-item">
      <button type="button" class="link relation-source-name" data-related-open data-related-kb="${escapeAttr(kb)}" data-related-id="${escapeAttr(source.id)}"${page} title="${escapeAttr(tip)}">${escapeHtml(source.title || source.standardNo || source.id)}</button>${pageButtons ? pageButtonsHtml(source, kb) : source.pages?.length ? `<span class="muted relation-pages">（${escapeHtml(pageText(source.pages))}）</span>` : ""}
    </span>`;
  }).join("") + (sourceDocs.length > shown.length
    ? `<span class="muted relation-more">等 ${sourceDocs.length} 篇</span>`
    : "");
}

/** 原文的「相关知识页」链接（维护页不含；由后端只从显式引用关系给出）。 */
export function relatedKnowledgeLinks(doc, kb, { limit = Infinity, pageButtons = false } = {}) {
  const related = Array.isArray(doc?.relatedKnowledge) ? doc.relatedKnowledge : [];
  if (related.length === 0) return "";
  const shown = related.slice(0, Math.max(0, limit));
  return shown.map((note) => {
    const tip = `打开知识页：${note.title}${note.pages?.length ? `（${pageText(note.pages)}）` : ""}`;
    return `<span class="relation-note-item">
      <button type="button" class="link relation-note-name" data-related-open data-related-kb="${escapeAttr(kb)}" data-related-id="${escapeAttr(note.id)}" title="${escapeAttr(tip)}">${escapeHtml(note.title)}</button>${pageButtons ? pageButtonsHtml(note, kb) : note.pages?.length ? `<span class="muted relation-pages">（${escapeHtml(pageText(note.pages))}）</span>` : ""}
    </span>`;
  }).join("") + (related.length > shown.length
    ? `<span class="muted relation-more">等 ${related.length} 篇</span>`
    : "");
}

export function sourceDocsCount(doc) {
  return Array.isArray(doc?.sourceDocs) ? doc.sourceDocs.length : 0;
}

export function relatedKnowledgeCount(doc) {
  return Array.isArray(doc?.relatedKnowledge) ? doc.relatedKnowledge.length : 0;
}
