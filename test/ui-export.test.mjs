/**
 * 导出弹窗选项与概览入口。
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  canOfferLocalCleanup,
  exportDownloadHint,
  exportLocalCopyLine,
  exportOptionBody,
  exportPrimaryLabel,
} from "../ui/views/export.js";
import { renderOverview } from "../ui/views/overview.js";

const icons = { upload: "", archive: "", search: "", chevron: "", database: "", plus: "" };
const fmtNumber = (value) => String(value ?? 0);

test("导出选项映射到 format/includeSources", () => {
  assert.deepEqual(exportOptionBody("zip"), { format: "zip", includeSources: false });
  assert.deepEqual(exportOptionBody("zip-sources"), { format: "zip", includeSources: true });
  assert.deepEqual(exportOptionBody("md"), { format: "md" });
  assert.deepEqual(exportOptionBody("zip", ["d1", "d2"]), { format: "zip", includeSources: false, docIds: ["d1", "d2"] });
});

test("概览页有导入/导出知识库入口", () => {
  const state = {
    kbs: [],
    filter: "all",
    query: "",
    server: { kbRoot: "/tmp/kb" },
  };
  const html = renderOverview(state, { icons, fmtNumber });
  assert.match(html, /data-action="import-package"/);
  assert.match(html, /data-action="export-kb"/);
  assert.match(html, /导入知识库包/);
  assert.match(html, /导出知识库/);
});

test("导出完成先显示本机路径：下载与否都不影响文件已经在磁盘上", () => {
  const local = exportLocalCopyLine({ path: "/Users/me/kb/RTDS/exports/a.zip" }, { path: "", deleted: false });
  assert.equal(local.path, "/Users/me/kb/RTDS/exports/a.zip");
  assert.equal(local.label, "已生成在本机");
  assert.equal(local.deleted, false);

  const deleted = exportLocalCopyLine({ path: "/x/a.zip" }, { path: "/x/a.zip", deleted: true });
  assert.equal(deleted.label, "本机副本已删除");
  assert.equal(deleted.deleted, true);

  assert.deepEqual(exportLocalCopyLine({}, { path: "", deleted: false }), { path: "", label: "", deleted: false });
});

test("只保留一份：勾选项与按钮文案随本机副本状态变化", () => {
  const idle = { status: "idle" };
  const done = { status: "done" };
  assert.equal(canOfferLocalCleanup(idle, { path: "/x/a.zip", deleted: false }), true);
  assert.equal(canOfferLocalCleanup(done, { path: "/x/a.zip", deleted: false }), false);
  assert.equal(canOfferLocalCleanup({ status: "delegated" }, { path: "/x/a.zip", deleted: false }), false);
  assert.equal(canOfferLocalCleanup({ status: "error" }, { path: "/x/a.zip", deleted: false }), true);
  assert.equal(canOfferLocalCleanup(idle, { path: "/x/a.zip", deleted: true }), false);
  assert.equal(canOfferLocalCleanup(idle, { path: "" }), false);

  assert.match(exportDownloadHint(done, { path: "/x/a.zip", deleted: true }), /本机只剩这一份/);
  assert.match(exportDownloadHint(done, { path: "/x/a.zip", deleted: false }), /下载完成/);
  assert.match(exportDownloadHint(idle, { path: "/x/a.zip", deleted: false }), /会另存一份/);
  assert.match(exportDownloadHint(idle, { path: "/x/a.zip", deleted: true }), /重新导出/);
  assert.match(exportDownloadHint({ status: "delegated" }, { path: "/x/a.zip", deleted: false }), /浏览器/);

  assert.equal(exportPrimaryLabel(idle, { path: "/x/a.zip", deleted: false }), "下载文件");
  assert.equal(exportPrimaryLabel(done, { path: "/x/a.zip", deleted: false }), "重新下载");
  assert.equal(exportPrimaryLabel({ status: "error" }, { path: "/x/a.zip", deleted: false }), "重试下载");
  assert.equal(exportPrimaryLabel(done, { path: "/x/a.zip", deleted: true }), "重新导出");
});
