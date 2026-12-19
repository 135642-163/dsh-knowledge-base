import test from "node:test";
import assert from "node:assert/strict";
import { buildRelationIndex, linkedDocsOf, parseSourceAnchor, sourceDocsOf } from "../lib/relations.js";

test("parseSourceAnchor 支持 docId、#pN、#N 与 N-M 范围", () => {
  assert.deepEqual(parseSourceAnchor("abcdef123456#p2"), { id: "abcdef123456", pages: [2] });
  assert.deepEqual(parseSourceAnchor("abcdef123456#4-5"), { id: "abcdef123456", pages: [4, 5] });
  assert.deepEqual(parseSourceAnchor("abcdef123456"), { id: "abcdef123456", pages: [] });
  assert.equal(parseSourceAnchor("[[某标题]]"), null);
});

test("buildRelationIndex 只从显式 sources 生成，维护页不进相关知识页", () => {
  const docs = [
    { id: "s1", title: "源标准一", standardNo: "GB/T 1-2024", type: "pdf-text", pages: 20 },
    { id: "s2", title: "源标准二", type: "pdf-text", pages: 10 },
    {
      id: "k1", title: "知识页一", type: "note", noteRole: "knowledge", status: "ready",
      sources: ["s1#p1", "s1#p3", "s1#p4", "s2#p10", "missing#p1"],
    },
    { id: "m1", title: "维护页一", type: "note", noteRole: "maintenance", sources: ["s1#p9"] },
  ];
  const rel = buildRelationIndex(docs);
  assert.deepEqual(rel.sourceDocsByDoc.get("k1").map((s) => [s.id, s.pages]), [["s1", [1, 3, 4]], ["s2", [10]]]);
  assert.deepEqual(rel.relatedBySource.get("s1"), [{ id: "k1", title: "知识页一", pages: [1, 3, 4] }]);
  assert.deepEqual(rel.relatedBySource.get("s2"), [{ id: "k1", title: "知识页一", pages: [10] }]);
  assert.equal(rel.relatedBySource.get("s1").some((entry) => entry.id === "m1"), false);
});

test("无 sources 的笔记/普通文档没有关系；不存在的来源被忽略", () => {
  const docs = [
    { id: "s1", title: "源标准一", type: "pdf-text" },
    { id: "k0", title: "无来源页", type: "note", noteRole: "knowledge" },
    { id: "k1", title: "引用缺失来源", type: "note", noteRole: "knowledge", sources: ["missing#p2"] },
  ];
  const rel = buildRelationIndex(docs);
  assert.equal(rel.relatedBySource.get("s1"), undefined);
  assert.deepEqual(sourceDocsOf(docs[0], rel.docsById), []);
  assert.equal(rel.sourceDocsByDoc.get("k0").length, 0);
  assert.equal(rel.sourceDocsByDoc.get("k1").length, 0);
});

test("linkedDocsOf 只收 linksOut 里的笔记（wikilink 目标），过滤原文和缺失 id", () => {
  const docs = [
    { id: "s1", title: "原文一", type: "pdf-text" },
    { id: "k1", title: "知识页一", type: "note", noteRole: "knowledge" },
    { id: "m1", title: "维护页一", type: "note", noteRole: "maintenance" },
    { id: "from", title: "源页", type: "note", noteRole: "knowledge", linksOut: ["k1", "s1", "missing", "m1", "k1"] },
  ];
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  assert.deepEqual(linkedDocsOf(docs[3], byId), [
    { id: "k1", title: "知识页一", noteRole: "knowledge" },
    { id: "m1", title: "维护页一", noteRole: "maintenance" },
  ]);
});
