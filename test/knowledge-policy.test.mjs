import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { POLICY_VERSION, BASE_KNOWLEDGE_POLICIES } from "../lib/knowledge-policy-templates.js";
import { baseKnowledgePolicy } from "../lib/knowledge-policy.js";
import { createKb, resetKnowledgePolicy, saveKnowledgePolicy, updateKbMeta } from "../lib/kbmeta.js";
import { readManifest } from "../lib/store.js";
import { summarizeKb } from "../lib/web/data.js";

test("四类基础策略 v1.0 存在、非空且同类型复制内容相同", () => {
  assert.equal(POLICY_VERSION, "1.0");
  assert.deepEqual(Object.keys(BASE_KNOWLEDGE_POLICIES), ["标准规范类", "书籍手册类", "专题资料类", "公文制度类"]);
  for (const [type, template] of Object.entries(BASE_KNOWLEDGE_POLICIES)) {
    assert.equal(template.version, POLICY_VERSION);
    assert.ok(template.text.length > 300, type);
    const copy = baseKnowledgePolicy(type);
    assert.equal(copy.baseType, type);
    assert.equal(copy.customized, false);
    assert.equal(copy.text, template.text);
  }
  assert.equal(baseKnowledgePolicy(""), null);
});

test("新建库按类型复制策略；改本库只写本库；改类型不静默覆盖自定义", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "kb-policy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const a = await createKb(root, { name: "甲", kbType: "专题资料类" });
  const b = await createKb(root, { name: "乙", kbType: "专题资料类" });
  const ma = await readManifest(a.dir);
  const mb = await readManifest(b.dir);
  const source = BASE_KNOWLEDGE_POLICIES["专题资料类"].text;
  assert.equal(ma.knowledgePolicy.text, source);
  assert.equal(mb.knowledgePolicy.text, source);
  assert.equal(ma.knowledgePolicy.customized, false);

  await saveKnowledgePolicy(root, "甲", source + "\n\n本库追加：先做试验项目地图。");
  const afterA = await readManifest(a.dir);
  const afterB = await readManifest(b.dir);
  assert.equal(afterA.knowledgePolicy.customized, true);
  assert.equal(afterB.knowledgePolicy.text, source);
  assert.equal(BASE_KNOWLEDGE_POLICIES["专题资料类"].text, source, "基础模板不能被本库修改");
  assert.equal(afterB.knowledgePolicy.customized, false);

  // 已自定义的策略：改类型保留原策略（不自动覆盖）；可手动恢复当前类型基础策略。
  await updateKbMeta(root, "甲", { kbType: "书籍手册类" });
  const kept = await readManifest(a.dir);
  assert.equal(kept.kbType, "书籍手册类");
  assert.equal(kept.knowledgePolicy.baseType, "专题资料类");
  assert.equal(kept.knowledgePolicy.customized, true);
  assert.equal(kept.knowledgePolicy.text, source + "\n\n本库追加：先做试验项目地图。");

  await resetKnowledgePolicy(root, "甲");
  const reset = await readManifest(a.dir);
  assert.equal(reset.knowledgePolicy.baseType, "书籍手册类");
  assert.equal(reset.knowledgePolicy.text, BASE_KNOWLEDGE_POLICIES["书籍手册类"].text);
  assert.equal(reset.knowledgePolicy.customized, false);

  // 未自定义的同类型库乙：改类型后自动跟随新类型基础策略。
  await updateKbMeta(root, "乙", { kbType: "标准规范类" });
  const followed = await readManifest(b.dir);
  assert.equal(followed.knowledgePolicy.baseType, "标准规范类");
  assert.equal(followed.knowledgePolicy.text, BASE_KNOWLEDGE_POLICIES["标准规范类"].text);

  // UI 的 summarizeKb 也必须带出策略状态。
  const summary = await summarizeKb(root, { name: "甲", dir: "甲" });
  assert.equal(summary.knowledgePolicy.customized, false);
  assert.equal(summary.kbType, "书籍手册类");
});

test("未分类新库没有策略；设置类型后才复制；已有策略不静默升级 baseVersion", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "kb-policy-2-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const c = await createKb(root, { name: "丙" });
  assert.equal((await readManifest(c.dir)).knowledgePolicy ?? null, null);

  await updateKbMeta(root, "丙", { kbType: "公文制度类" });
  const afterType = await readManifest(c.dir);
  assert.equal(afterType.knowledgePolicy.baseType, "公文制度类");
  assert.equal(afterType.knowledgePolicy.baseVersion, "1.0");

  // 把版本的 baseVersion 改成旧号，再读：不得自动改写为最新模板。
  const raw = JSON.parse(JSON.stringify(afterType));
  raw.knowledgePolicy.baseVersion = "0.9";
  const { writeManifestAtomic } = await import("../lib/store.js");
  await writeManifestAtomic(c.dir, raw);
  const old = await readManifest(c.dir);
  assert.equal(old.knowledgePolicy.baseVersion, "0.9");
  assert.equal(old.knowledgePolicy.text, BASE_KNOWLEDGE_POLICIES["公文制度类"].text);
});
