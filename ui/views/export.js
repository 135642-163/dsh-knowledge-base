/**
 * 工作台「导出知识库」弹窗：正文包 / 完整包 / 单文件 Markdown。
 *
 * 后端先把包写到 <知识库>/exports/，前端轮询 job。导出完成时**先显示本机路径**
 * （不然用户会以为「没点下载就没有文件」），再让用户决定要不要另存一份；
 * 另存时提供「下载后删除 exports/ 里的那份」勾选，避免同一份包在本机存两遍。
 */
import { api, ApiError } from "../api.js";
import { downloadExportFile, formatBytes, progressPercent, progressText } from "../download-progress.js";

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char]));
}

function errorText(error) {
  return error instanceof ApiError ? error.message : String(error?.message ?? error);
}

const OPTIONS = [
  {
    id: "zip",
    label: "正文包（.zip，不含原件）",
    detail: "含解析后的完整 markdown、分块与清单；可再导入、检索、阅读、编辑，但不能看原始页面或重新 OCR/解析",
    includeSources: false,
  },
  {
    id: "zip-sources",
    label: "完整包（.zip，含原件）",
    detail: "正文包 + sources/ 原始 PDF/Word 等；可完整迁移、看原件、重新 OCR/解析；库大时可能有数 GB",
    includeSources: true,
  },
  {
    id: "md",
    label: "单文件 Markdown",
    detail: "把整库正文拼成一个 .md（带目录）；适合阅读或上传给对话产品，但不能作为知识库导入（会变成一篇资料）",
    includeSources: false,
  },
];

export function exportOptionBody(option, docIds = null) {
  const base = option === "md"
    ? { format: "md" }
    : { format: "zip", includeSources: option === "zip-sources" };
  return Array.isArray(docIds) && docIds.length > 0 ? { ...base, docIds } : base;
}

/** 本机落盘位置：导出完成后先告诉用户文件已经在那儿了。 */
export function exportLocalCopyLine(result, localCopy) {
  const path = String(localCopy?.path || result?.path || "").trim();
  if (path === "") return { path: "", label: "", deleted: false };
  const deleted = localCopy?.deleted === true;
  return { path, label: deleted ? "本机副本已删除" : "已生成在本机", deleted };
}

/**
 * 只有「本机那份还在、且还没下载完」时才需要问「下载后要不要删掉它」。
 * 浏览器托管下载（delegated）无法确认是否落盘，不自动删，改由「删除本机文件」按钮处理。
 */
export function canOfferLocalCleanup(download, localCopy) {
  if (localCopy?.path === undefined || localCopy?.path === "" || localCopy?.deleted === true) return false;
  return download?.status !== "done" && download?.status !== "delegated";
}

/** 下载区提示文案（区分：本机副本已删 / 刚下载完 / 浏览器托管 / 出错 / 还没下）。 */
export function exportDownloadHint(download, localCopy) {
  const deleted = localCopy?.deleted === true;
  if (download?.status === "done" && deleted) {
    return "已另存到你选择的位置，并删除了知识库 exports/ 里的副本：本机只剩这一份。";
  }
  switch (download?.status) {
    case "done":
      return "下载完成，已保存到本机。";
    case "delegated":
      return deleted
        ? "已交给浏览器下载。本机 exports/ 中的副本已删除；若浏览器下载失败，请重新导出。"
        : "文件较大，已交给浏览器下载；进度见浏览器下载栏。下载完成后再点「删除本机文件」清掉 exports/ 里的那份。";
    case "error":
      return "可以重试下载；若持续失败，请检查网络或改用 kb_export 导出。";
    case "downloading":
      return "正在下载到本机，期间请勿关闭页面。";
    default:
      return deleted
        ? "本机副本已删除；要再取一份请点「重新导出」。"
        : "文件已经在本机；点「下载文件」会另存一份到你选择的位置。";
  }
}

/** 主按钮文案：本机副本删掉之后不能「重新下载」，只能重新导出。 */
export function exportPrimaryLabel(download, localCopy) {
  if (localCopy?.deleted === true) return "重新导出";
  const status = download?.status;
  if (status === "done") return "重新下载";
  if (status === "error") return "重试下载";
  if (status === "downloading") return "正在下载…";
  return "下载文件";
}

export function openExportModal({ name, docIds = null, notify = () => {}, onFinished = () => {} } = {}) {
  const node = document.createElement("div");
  node.className = "overlay";
  node.innerHTML = `<div class="modal" role="dialog" aria-modal="true"></div>`;
  document.body.appendChild(node);
  const modal = node.querySelector(".modal");

  const state = {
    phase: "choose",
    choice: "zip",
    job: null,
    jobId: "",
    error: "",
    docIds: Array.isArray(docIds) && docIds.length > 0 ? docIds : null,
    title: "",
    note: "",
    timer: null,
    closed: false,
    download: { status: "idle", loaded: 0, total: 0, error: "", cleanupError: "" },
    // 本机 exports/ 里的那份：path 由后端 job.result.path 给出，deleted=用户选择只保留一份
    localCopy: { path: "", deleted: false },
    removeLocal: true,
    // 「删除本机文件」是二次确认：第一次点只切换按钮，避免误删后还要重新导出
    confirmClean: false,
  };

  function close() {
    if (state.closed) return;
    state.closed = true;
    if (state.timer) clearTimeout(state.timer);
    document.removeEventListener("keydown", onKeydown);
    node.remove();
    onFinished();
  }

  function onKeydown(event) {
    if (event.key === "Escape") close();
  }
  document.addEventListener("keydown", onKeydown);

  function render() {
    if (state.closed) return;
    if (state.phase === "choose") modal.innerHTML = chooseHtml();
    else if (state.phase === "running") modal.innerHTML = runningHtml();
    else modal.innerHTML = doneHtml();
    bind();
  }

  function chooseHtml() {
    return `<div class="modal-form">
      <h2>导出「${escapeHtml(name)}」</h2>
      <p class="muted">「正文」是插件解析/OCR 后的完整文字内容（不是摘要）；原始 PDF/图片只存在于「完整包」。</p>
      <p class="muted">导出在后台生成，文件先写到知识库 exports/ 目录；完成后会显示本机路径，你可以再决定是否另存一份。</p>
      <div class="package-modes">
        ${OPTIONS.map((option) => `<label class="package-mode">
          <input type="radio" name="export-choice" value="${option.id}" ${state.choice === option.id ? "checked" : ""} />
          <span><strong>${escapeHtml(option.label)}</strong><br /><span class="muted">${escapeHtml(option.detail)}</span></span>
        </label>`).join("")}
      </div>
      <label class="field"><span>交付标题（可选，写入 README）</span>
        <input name="export-title" maxlength="120" value="${escapeHtml(state.title)}" placeholder="例如：某项目电压偏差标准清单" autocomplete="off" />
      </label>
      <label class="field"><span>交付说明（可选，写入 README）</span>
        <textarea name="export-note" maxlength="2000" rows="3" placeholder="说明交付范围、用途或引用约定…">${escapeHtml(state.note)}</textarea>
      </label>
      ${state.error ? `<p class="form-error">${escapeHtml(state.error)}</p>` : ""}
      <div class="modal-actions">
        <button type="button" class="btn primary" data-start>开始导出</button>
        <button type="button" class="btn" data-close>取消</button>
      </div>
    </div>`;
  }

  function runningHtml() {
    const progress = state.job?.progress ?? {};
    const phase = progress.phase === "done" ? "收尾" : "正在生成";
    return `<div class="modal-form">
      <h2>正在导出「${escapeHtml(name)}」</h2>
      <div class="progress-line"><strong>${escapeHtml(phase)}</strong>
        <span class="muted">${Number(progress.done) || 0}/${Number(progress.total) || 1}</span>
      </div>
      <p class="muted">大库（含原件）可能需要几十秒，可关闭弹窗；导出任务会继续。</p>
      <div class="modal-actions"><button type="button" class="btn" data-close>关闭</button></div>
    </div>`;
  }

  function doneHtml() {
    const job = state.job ?? {};
    const result = job.result ?? {};
    if (job.status !== "succeeded") {
      return `<div class="modal-form">
        <h2>导出失败</h2>
        <p class="form-error">${escapeHtml(job.detail || "未知错误")}</p>
        <div class="modal-actions"><button type="button" class="btn" data-close>关闭</button></div>
      </div>`;
    }
    const download = state.download;
    const busy = download.status === "downloading";
    const percent = progressPercent(download.loaded, download.total);
    const bar = download.status === "downloading"
      ? `<div class="download-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"${percent === null ? "" : ` aria-valuenow="${percent}"`}>
          <div class="download-bar" data-download-bar style="width:${percent ?? 0}%"></div>
        </div>
        <p class="muted download-text" data-download-text>${escapeHtml(progressText(download.loaded, download.total))}</p>`
      : "";
    const local = exportLocalCopyLine(result, state.localCopy);
    const pathRow = local.path === ""
      ? ""
      : `<p class="export-path">
          <span class="muted">${escapeHtml(local.label)}：</span>
          <code title="${escapeHtml(local.path)}">${escapeHtml(local.path)}</code>
          ${local.deleted ? "" : `<button type="button" class="btn mini" data-copy-path>复制路径</button>`}
        </p>`;
    const cleanupRow = canOfferLocalCleanup(download, state.localCopy)
      ? `<label class="export-clean">
          <input type="checkbox" data-remove-local ${state.removeLocal ? "checked" : ""} />
          <span>下载后删除知识库 exports/ 里的这份（避免同一份包在本机存两遍）</span>
        </label>`
      : "";
    const errorLine = download.status === "error"
      ? `<p class="form-error">${escapeHtml(download.error)}</p>`
      : "";
    const cleanupError = download.cleanupError
      ? `<p class="form-error">删除本机副本失败：${escapeHtml(download.cleanupError)}</p>`
      : "";
    const primary = local.deleted
      ? `<button type="button" class="btn primary" data-reexport>${escapeHtml(exportPrimaryLabel(download, state.localCopy))}</button>`
      : `<button type="button" class="btn primary" data-download ${busy ? "disabled" : ""}>${escapeHtml(exportPrimaryLabel(download, state.localCopy))}</button>`;
    const cleanButton = local.path === "" || local.deleted
      ? ""
      : state.confirmClean
        ? `<button type="button" class="btn danger" data-clean-confirm>确认删除本机文件</button>
           <button type="button" class="btn" data-clean-cancel>取消</button>`
        : `<button type="button" class="btn" data-clean ${busy ? "disabled" : ""}>删除本机文件</button>`;
    return `<div class="modal-form">
      <h2>导出完成</h2>
      <p>${escapeHtml(result.docs ?? 0)} 篇 · ${formatBytes(result.bytes)} · ${escapeHtml(result.fileName ?? "")}</p>
      ${pathRow}
      ${bar}
      ${errorLine}
      ${cleanupError}
      ${cleanupRow}
      <p class="muted download-hint">${escapeHtml(exportDownloadHint(download, state.localCopy))}</p>
      <div class="modal-actions">
        ${primary}
        ${cleanButton}
        <button type="button" class="btn" data-close>关闭</button>
      </div>
    </div>`;
  }

  /** 只更新进度条与文案，避免每收到一个 chunk 就重绘整个弹窗。 */
  function paintDownloadProgress() {
    if (state.closed) return;
    const download = state.download;
    const percent = progressPercent(download.loaded, download.total);
    const bar = modal.querySelector("[data-download-bar]");
    const text = modal.querySelector("[data-download-text]");
    if (bar) bar.style.width = `${percent ?? 0}%`;
    if (text) text.textContent = progressText(download.loaded, download.total);
  }

  /** 删掉知识库 exports/ 里那份；返回错误文案（成功返回空串）。 */
  async function removeLocalCopy() {
    if (state.localCopy.path === "" || state.localCopy.deleted) return "";
    const fileName = String(state.job?.result?.fileName ?? "");
    if (fileName === "") return "";
    try {
      await api.deleteExport(name, fileName);
      state.localCopy.deleted = true;
      return "";
    } catch (error) {
      return errorText(error);
    }
  }

  async function confirmRemoveLocalCopy() {
    if (state.localCopy.path === "" || state.localCopy.deleted) return;
    const failure = await removeLocalCopy();
    state.confirmClean = false;
    if (state.closed) return;
    state.download.cleanupError = failure;
    notify(failure === "" ? "已删除本机导出文件" : "删除失败", failure === "" ? "info" : "error");
    render();
  }

  async function copyPath() {
    const path = state.localCopy.path;
    if (path === "") return;
    try {
      await navigator.clipboard.writeText(path);
      notify("路径已复制", "info");
    } catch {
      notify("复制失败，请手动选择路径", "error");
    }
  }

  async function startDownload() {
    if (state.closed || state.download.status === "downloading") return;
    const result = state.job?.result ?? {};
    if (!result.fileName) return;
    const url = api.exportUrl(name, result.fileName);
    state.download = {
      status: "downloading",
      loaded: 0,
      total: Number(result.bytes) || 0,
      error: "",
      cleanupError: "",
    };
    render();
    try {
      const outcome = await downloadExportFile({
        url,
        fileName: result.fileName,
        totalBytes: state.download.total,
        onProgress: ({ loaded, total }) => {
          state.download.loaded = loaded;
          if (total > 0) state.download.total = total;
          paintDownloadProgress();
        },
      });
      if (state.closed) return;
      if (outcome.mode === "canceled") {
        state.download = { status: "idle", loaded: 0, total: 0, error: "", cleanupError: "" };
      } else if (outcome.mode === "browser") {
        // 托管给浏览器时无法确认是否真的落盘，先不自动删，留给用户按「删除本机文件」处理。
        state.download.status = "delegated";
      } else {
        state.download.status = "done";
        if (state.removeLocal) {
          state.download.cleanupError = await removeLocalCopy();
        }
      }
      render();
    } catch (error) {
      if (state.closed) return;
      state.download.status = "error";
      state.download.error = errorText(error);
      render();
    }
  }

  function bind() {
    modal.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", close));
    modal.querySelectorAll("input[name='export-choice']").forEach((input) => input.addEventListener("change", () => {
      state.choice = input.value;
    }));
    modal.querySelector("[name='export-title']")?.addEventListener("input", (event) => {
      state.title = event.target.value;
    });
    modal.querySelector("[name='export-note']")?.addEventListener("input", (event) => {
      state.note = event.target.value;
    });
    modal.querySelector("[data-remove-local]")?.addEventListener("change", (event) => {
      state.removeLocal = event.target.checked;
    });
    modal.querySelector("[data-start]")?.addEventListener("click", () => { void start(); });
    modal.querySelector("[data-download]")?.addEventListener("click", () => { void startDownload(); });
    modal.querySelector("[data-reexport]")?.addEventListener("click", () => { void start(); });
    modal.querySelector("[data-clean]")?.addEventListener("click", () => {
      state.confirmClean = true;
      render();
    });
    modal.querySelector("[data-clean-cancel]")?.addEventListener("click", () => {
      state.confirmClean = false;
      render();
    });
    modal.querySelector("[data-clean-confirm]")?.addEventListener("click", () => { void confirmRemoveLocalCopy(); });
    modal.querySelector("[data-copy-path]")?.addEventListener("click", () => { void copyPath(); });
  }

  async function start() {
    state.phase = "running";
    state.error = "";
    if (state.timer) clearTimeout(state.timer);
    state.job = null;
    state.download = { status: "idle", loaded: 0, total: 0, error: "", cleanupError: "" };
    state.localCopy = { path: "", deleted: false };
    state.confirmClean = false;
    render();
    try {
      const started = await api.exportKb(name, {
        ...exportOptionBody(state.choice, state.docIds),
        ...(state.title.trim() ? { title: state.title.trim() } : {}),
        ...(state.note.trim() ? { note: state.note.trim() } : {}),
      });
      state.jobId = started?.jobId;
      if (!state.jobId) throw new Error("导出任务没有返回 jobId");
      await poll();
    } catch (error) {
      state.phase = "choose";
      state.error = errorText(error);
      render();
    }
  }

  async function poll() {
    if (state.closed) return;
    try {
      const job = await api.job(state.jobId);
      state.job = job;
      if (state.closed) return;
      if (job?.status === "running") {
        render();
        state.timer = setTimeout(() => { void poll(); }, 1000);
        return;
      }
      if (job?.status === "succeeded") {
        state.localCopy = { path: String(job.result?.path ?? ""), deleted: false };
      }
      state.phase = "done";
      notify(job?.status === "succeeded" ? "导出完成" : "导出失败", job?.status === "succeeded" ? "info" : "error");
      render();
    } catch (error) {
      state.phase = "done";
      state.job = { status: "failed", detail: errorText(error) };
      render();
    }
  }

  render();
}
