import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KB_TYPES, isStandardKbType, kbTypeLabel, normalizeKbType } from "../lib/kb-type.js";
import { createKb, updateKbMeta } from "../lib/kbmeta.js";
import { listKbs, readManifest } from "../lib/store.js";
import { summarizeKb } from "../lib/web/data.js";

test("kbType 只接受四类；空值和非法值归为未分类", () => {
  assert.deepEqual([...KB_TYPES], ["标准规范类", "书籍手册类", "专题资料类", "公文制度类"]);
  assert.equal(normalizeKbType(" 标准规范类 "), "标准规范类");
  assert.equal(normalizeKbType(""), "");
  assert.equal(normalizeKbType("其他"), "");
  assert.equal(normalizeKbType(undefined), "");
  assert.equal(kbTypeLabel("电能质量"), "未分类");
  assert.equal(isStandardKbType("标准规范类"), true);
  assert.equal(isStandardKbType("书籍手册类"), false);
});

test("createKb/updateKbMeta 持久化 kbType；listKbs 与 summarizeKb 带回", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "kb-type-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { dir } = await createKb(root, { name: "类型测试", kbType: "专题资料类" });
  assert.equal((await readManifest(dir)).kbType, "专题资料类");
  const row = (await listKbs(root)).find((kb) => kb.name === "类型测试");
  assert.equal(row.kbType, "专题资料类");
  const summary = await summarizeKb(root, { name: "类型测试", dir: "类型测试" });
  assert.equal(summary.kbType, "专题资料类");

  await updateKbMeta(root, "类型测试", { kbType: "标准规范类" });
  assert.equal((await readManifest(dir)).kbType, "标准规范类");
  await updateKbMeta(root, "类型测试", { kbType: "不存在" });
  assert.equal((await readManifest(dir)).kbType, "");
});
