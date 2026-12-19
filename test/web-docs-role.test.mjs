/**
 * 工作台 listDocs 的页面角色：role=source/knowledge/maintenance 筛选与统计拆分。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createKb } from "../lib/kbmeta.js";
import { formatStats, listDocs } from "../lib/web/data.js";

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "kb-docs-role-"));
  const kbRoot = join(root, "kb");
  await createKb(kbRoot, { name: "角色测试" });
  const dir = join(kbRoot, "角色测试");
  const manifest = JSON.parse(await readFile(join(dir, "kb.json"), "utf8"));
  manifest.docs.push(
    { id: "src1", title: "GB/T 14549-1993 电能质量 公用电网谐波", standardNo: "GB/T 14549-1993", type: "pdf-text", status: "ready", trust: "high" },
    {
      id: "k1", title: "知识页一", type: "note", kind: "topic", noteRole: "knowledge", status: "ready",
      trust: "medium", summary: "知识页摘要", sources: ["src1#p2"], updatedAt: "2026-12-19T00:00:00.000Z",
    },
    {
      id: "m1", title: "维护页一", type: "note", kind: "note", noteRole: "maintenance", status: "ready",
      trust: "medium", summary: "维护页摘要", sources: [], updatedAt: "2026-12-19T00:00:00.000Z",
    },
    // 旧记录缺 noteRole：按知识页兜底，不能在 UI 消失。
    { id: "legacy", title: "旧笔记", type: "note", kind: "concept", status: "ready", trust: "medium" },
  );
  await writeFile(join(dir, "kb.json"), JSON.stringify(manifest), "utf8");
  return { root, kbRoot };
}

test("listDocs 按 role 筛选原文、知识页、维护页；缺省 noteRole 按知识页", async (t) => {
  const { root, kbRoot } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));

  const source = await listDocs(kbRoot, "角色测试", { role: "source" });
  assert.deepEqual(source.docs.map((d) => d.id), ["src1"]);
  assert.equal(source.docs[0].noteRole, "source");
  assert.deepEqual(source.docs[0].relatedKnowledge, [{ id: "k1", title: "知识页一", pages: [2] }]);

  const knowledge = await listDocs(kbRoot, "角色测试", { role: "knowledge" });
  assert.deepEqual(knowledge.docs.map((d) => d.id).sort(), ["k1", "legacy"]);
  assert.equal(knowledge.docs.find((d) => d.id === "k1").noteRole, "knowledge");
  assert.equal(knowledge.docs.find((d) => d.id === "k1").kind, "topic");
  assert.deepEqual(knowledge.docs.find((d) => d.id === "k1").sources, ["src1#p2"]);
  assert.equal(knowledge.docs.find((d) => d.id === "k1").sourceDocs[0].title, "GB/T 14549-1993 电能质量 公用电网谐波");
  assert.deepEqual(knowledge.docs.find((d) => d.id === "k1").sourceDocs[0].pages, [2]);

  // 知识页列表检索：搜来源文档的标准号 14549 → 命中引用该来源的知识页。
  const bySource = await listDocs(kbRoot, "角色测试", { role: "knowledge", query: "14549" });
  assert.deepEqual(bySource.docs.map((d) => d.id), ["k1"]);

  const maintenance = await listDocs(kbRoot, "角色测试", { role: "maintenance" });
  assert.deepEqual(maintenance.docs.map((d) => d.id), ["m1"]);
  assert.equal(maintenance.docs[0].noteRole, "maintenance");

  const all = await listDocs(kbRoot, "角色测试", {});
  assert.equal(all.total, 4);
});

test("formatStats 给出原文/知识页/维护页三项计数，notes 保持总数", async (t) => {
  const { root, kbRoot } = await setup();
  t.after(() => rm(root, { recursive: true, force: true }));
  const all = await listDocs(kbRoot, "角色测试", {});
  const stats = formatStats(all.docs);
  assert.equal(stats.sources, 1);
  assert.equal(stats.knowledge, 2);
  assert.equal(stats.maintenance, 1);
  assert.equal(stats.notes, 3);
});
