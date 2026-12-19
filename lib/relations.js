/**
 * 显式引用关系：只从 note.sources 的 docId / docId#pN 锚点提取。
 * 同一份索引同时用于知识页的“来源文档”与原文的“相关知识页”。
 */
import { noteRoleOf } from "./note-role.js";

/** 解析 sources 的一项：返回 docId 与页码范围（解析失败返回 null）。 */
export function parseSourceAnchor(raw) {
  const text = String(raw ?? "").trim();
  // [[标题]] 是 wiki 关系，不是原文页锚点；本索引只收原文 docId#pN。
  if (/^\[\[.*\]\]$/.test(text)) return null;
  const match = /^([^#\s]+)(?:#p?(\d+)(?:[-–](\d+))?)?$/i.exec(text);
  if (!match) return null;
  const from = match[2] ? Math.max(1, Math.round(Number(match[2]) || 0)) : 0;
  const to = match[3] && from > 0 ? Math.max(from, Math.round(Number(match[3]) || from)) : from;
  const pages = [];
  if (from > 0) {
    for (let page = from; page <= to && page - from < 500; page += 1) pages.push(page);
  }
  return { id: match[1], pages };
}

/** 把一篇笔记的 sources 归纳为来源文档列表（按首次出现顺序去重）。 */
export function sourceDocsOf(doc, docsById) {
  if (doc?.type !== "note") return [];
  const byId = docsById ?? new Map();
  const out = [];
  const seen = new Map();
  for (const raw of Array.isArray(doc.sources) ? doc.sources : []) {
    const parsed = parseSourceAnchor(raw);
    if (!parsed) continue;
    const source = byId.get(parsed.id);
    if (!source) continue;
    let entry = seen.get(parsed.id);
    if (!entry) {
      entry = {
        id: source.id,
        title: source.title ?? "",
        standardNo: source.standardNo ?? "",
        standardYear: Number.isFinite(source.standardYear) ? source.standardYear : null,
        pages: [],
      };
      seen.set(parsed.id, entry);
      out.push(entry);
    }
    for (const page of parsed.pages) {
      if (!entry.pages.includes(page)) entry.pages.push(page);
    }
  }
  return out;
}

/** 笔记正文里显式 [[wiki 链接]] 指向的知识页（linksOut 已由解析器写入）。 */
export function linkedDocsOf(doc, docsById) {
  if (doc?.type !== "note") return [];
  const byId = docsById ?? new Map();
  const out = [];
  const seen = new Set();
  for (const id of Array.isArray(doc.linksOut) ? doc.linksOut : []) {
    if (seen.has(id)) continue;
    const target = byId.get(id);
    if (!target || target.type !== "note") continue;
    seen.add(id);
    out.push({ id: target.id, title: target.title ?? "", noteRole: noteRoleOf(target) });
  }
  return out;
}

/**
 * 一次构建整库的引用关系：
 * - sourceDocsByDoc: noteId -> 来源文档列表
 * - relatedBySource: sourceDocId -> 引用它的知识页（不含维护页）列表
 * 不引入自动推荐，关系只来自显式 sources。
 */
export function buildRelationIndex(docs) {
  const list = Array.isArray(docs) ? docs : [];
  const docsById = new Map(list.map((doc) => [doc.id, doc]));
  const sourceDocsByDoc = new Map();
  const relatedBySource = new Map();
  for (const doc of list) {
    if (doc?.type !== "note") continue;
    const sourceDocs = sourceDocsOf(doc, docsById);
    sourceDocsByDoc.set(doc.id, sourceDocs);
    if (noteRoleOf(doc) === "maintenance") continue;
    for (const source of sourceDocs) {
      const sourceDoc = docsById.get(source.id);
      // 只把“原文”列进原文的「相关知识页」；不把笔记当原文。
      if (!sourceDoc || sourceDoc.type === "note") continue;
      let entries = relatedBySource.get(source.id);
      if (!entries) {
        entries = [];
        relatedBySource.set(source.id, entries);
      }
      entries.push({ id: doc.id, title: doc.title, pages: source.pages.slice() });
    }
  }
  for (const entries of relatedBySource.values()) {
    entries.sort((a, b) => String(a.title).localeCompare(String(b.title), "zh-Hans-CN"));
  }
  return { docsById, sourceDocsByDoc, relatedBySource };
}

/** 给搜索结果补关系字段：原文→相关知识页；笔记→来源原文。 */
export function relationFieldsForDoc(doc, relations) {
  if (!doc) return {};
  if (doc.type === "note") {
    const sourceDocs = relations.sourceDocsByDoc.get(doc.id) ?? [];
    return sourceDocs.length > 0 ? { sourceDocs } : {};
  }
  const relatedKnowledge = relations.relatedBySource.get(doc.id) ?? [];
  return relatedKnowledge.length > 0 ? { relatedKnowledge } : {};
}
