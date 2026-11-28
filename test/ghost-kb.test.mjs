/**
 * 0.43.4：读工具不许「顺手建库」。
 *
 * 事故复现：把 docId 当知识库名传给 kb_read（kb="4e2ba2296648"）时，旧实现走
 * readManifest() 的 ENOENT 懒创建分支，在库里留下一个 0 文档的空知识库，
 * 工作台侧栏就多出一个十六进制名字的空库。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply } from "../lib/index.js";
import { createKb } from "../lib/kbmeta.js";
import { importFileInto } from "../lib/pipeline.js";

async function setup() {
  const root = await mkdtemp(join(tmpdir(), "kb-ghost-"));
  const kbRoot = join(root, "kb");
  const tools = new Map();
  const ctx = {
    tools: { register(def) { tools.set(def.name, def); } },
    systemPrompt: { section() {} },
    get() { return undefined; },
  };
  await apply(ctx, { kbRoot, defaultKb: "default", partMaxChars: 500 });
  const exec = { agent: { session: { header: { cwd: root } } }, signal: new AbortController().signal };
  const { dir } = await createKb(kbRoot, { name: "RTDS" });
  const src = join(root, "手册.txt");
  await writeFile(src, "# 机柜供电\n\n交流进线与配电说明。\n", "utf8");
  const imported = await importFileInto(dir, { sourcePath: src, relKey: "手册.txt", title: "硬件手册", config: { partMaxChars: 500 } });
  const docId = imported.docId ?? imported.id ?? imported.doc?.id;
  return { root, kbRoot, tools, exec, docId };
}

async function missing(path) {
  try {
    await access(path);
    return false;
  } catch {
    return true;
  }
}

test("kb_read 把 docId 当库名时只报错，不创建空知识库", async () => {
  const { root, kbRoot, tools, exec, docId } = await setup();
  try {
    assert.ok(docId, "setup 应该拿到一个 docId");
    await assert.rejects(
      () => tools.get("kb_read").execute({ kb: docId, doc: docId, part: 1 }, exec),
      (error) => {
        assert.equal(error.code, "KB_NOT_FOUND");
        assert.match(error.message, /不存在/);
        assert.match(error.message, /是知识库「RTDS」里的文档/);
        assert.ok(error.message.includes(`kb="RTDS"`), "应提示正确写法");
        assert.ok(error.message.includes(`doc="${docId}"`), "应回显 docId");
        return true;
      }
    );
    assert.equal(await missing(join(kbRoot, docId)), true, "不该在磁盘上留下同名的空库目录");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("kb_list / kb_query 指定不存在的库只报错，不建库", async () => {
  const { root, kbRoot, tools, exec } = await setup();
  try {
    await assert.rejects(
      () => tools.get("kb_list").execute({ kb: "打错的库名" }, exec),
      (error) => error.code === "KB_NOT_FOUND" && /当前已有：RTDS/.test(error.message)
    );
    await assert.rejects(
      () => tools.get("kb_query").execute({ kb: "打错的库名", pattern: "配电" }, exec),
      (error) => error.code === "KB_NOT_FOUND"
    );
    assert.equal(await missing(join(kbRoot, "打错的库名")), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("kb_add_note 仍可以直接在新库里写第一篇笔记", async () => {
  const { root, kbRoot, tools, exec } = await setup();
  try {
    const added = await tools.get("kb_add_note").execute({ kb: "临时笔记库", title: "笔记", content: "正文。" }, exec);
    assert.ok(added.docId);
    await access(join(kbRoot, "临时笔记库", "kb.json"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
