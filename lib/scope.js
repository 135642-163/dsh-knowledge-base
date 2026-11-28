/**
 * 会话知识库范围语义：校验、懒继承快照、清理、21 工具矩阵解析。
 * 文件 I/O 在 lib/scope-store.js；这里只处理纯数据与工具调用契约。
 */
import { stat } from "node:fs/promises";
import { hasManifest, isDeleted, kbDirPath, listKbs, sanitizeKbName, tryReadManifest } from "./store.js";
import { listTrash } from "./kbmeta.js";
import { mutateScopes, readScopes, readScopesSync, scopeFilePath } from "./scope-store.js";
import { VIRTUAL_DOCS } from "./wiki.js";

export const OUT_OF_SCOPE = "KB_OUT_OF_SCOPE";
export const KB_REQUIRED = "KB_REQUIRED";
export const KB_DISABLED = "KB_DISABLED";
export const KB_DISABLED_MESSAGE =
  "本会话未启用知识库；请在输入框旁的知识库选择器中选择库或「全部」后重试";
export const MAX_SCOPE_KBS = 50;
// 工具路径的续期粒度：距上次续期不足 24h 时不重写 updatedAt，避免每次工具调用都写盘。
const RENEW_AFTER_MS = 24 * 3600 * 1000;
const MAX_SESSION_ID = 200;
const POLICIES = new Set(["single", "std", "kbAdmin"]);
const RESERVED_SESSION_IDS = new Set(["__proto__", "constructor", "prototype"]);
const ALL_SCOPE = Object.freeze({ mode: "all", kbs: Object.freeze([]), inheritedFrom: null, stored: false });
const warnedRoots = new Set();

export class ScopeError extends Error {
  constructor(message, code = OUT_OF_SCOPE, details) {
    super(message);
    this.name = "ScopeError";
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function normalizeSessionId(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text.length === 0 || text.length > MAX_SESSION_ID) return null;
  if (/[\u0000-\u001f\u007f]/.test(text)) return null;
  if (RESERVED_SESSION_IDS.has(text)) return null;
  return text;
}

function normalizeScope(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const inheritedFrom = typeof entry.inheritedFrom === "string" && entry.inheritedFrom !== ""
    ? entry.inheritedFrom
    : null;
  // 未知/缺失 mode 按「未启用」处理（fail closed）：只有显式 all 才代表全部库。
  const mode = entry.mode === "all" ? "all" : entry.mode === "selected" ? "selected" : "none";
  if (mode === "all") return { mode: "all", kbs: [], inheritedFrom: null };
  if (mode === "none") return { mode: "none", kbs: [], inheritedFrom };
  const kbs = Array.isArray(entry.kbs)
    ? [...new Set(entry.kbs.map((kb) => {
        if (typeof kb !== "string") return "";
        try { return sanitizeKbName(kb); } catch { return ""; }
      }).filter(Boolean))]
    : [];
  // 空 selected 不再等价全部：没有可用库就是「本会话未启用知识库」。
  if (kbs.length === 0) return { mode: "none", kbs: [], inheritedFrom };
  return { mode: "selected", kbs, inheritedFrom };
}

/** 从已解析的条目表里解析某个会话的生效范围（不查磁盘、不写盘）。 */
export function lookupScope(scopes, sessionId, parentSession = null) {
  if (!sessionId) return { ...ALL_SCOPE };
  const own = normalizeScope(scopes[sessionId]);
  if (own) return { ...own, stored: true };
  if (parentSession) {
    const parent = normalizeScope(scopes[parentSession]);
    if (parent) return { ...parent, inheritedFrom: parentSession, stored: false };
  }
  return { ...ALL_SCOPE };
}

/**
 * TTL 是否已过期。只对 selected 生效：none 是「本会话不启用知识库」的显式选择，
 * 过期删除会静默退回 all；all 过期后解析结果仍是 all，也没有清理必要。
 * 未知/缺失 mode 归一化为 none（fail closed），同样保留。
 * 缺 updatedAt / 非法时间视为有效。
 */
function isExpiredSelected(entry, now, ttlMs) {
  if (!(ttlMs > 0)) return false;
  if (normalizeScope(entry)?.mode !== "selected") return false;
  const updatedAt = Date.parse(String(entry?.updatedAt ?? ""));
  return Number.isFinite(updatedAt) && now - updatedAt > ttlMs;
}

/**
 * 只保留未过期的 selected 条目（0 = 不过期）；none/all 条目原样保留。
 * 返回新对象：readScopesSync 的视图是冻结的，不能原地删。
 */
function unexpiredScopes(scopes, ttlDays) {
  const days = Number(ttlDays);
  if (!(days > 0)) return scopes;
  const ttlMs = days * 86400000;
  const now = Date.now();
  const out = {};
  for (const [sessionId, entry] of Object.entries(scopes)) {
    if (isExpiredSelected(entry, now, ttlMs)) continue;
    out[sessionId] = entry;
  }
  return out;
}

export function scopeForSessionSync(root, sessionId, parentSession, ttlDays = 30) {
  const data = readScopesSync(root);
  return lookupScope(unexpiredScopes(data.scopes, ttlDays), normalizeSessionId(sessionId), normalizeSessionId(parentSession));
}

/**
 * 只核对 .scopes.json 里实际存过的库名（不枚举全库）：清单可读则按 mergedInto 分类；
 * 清单读不出来但目录还在（损坏/权限/EIO）时保留名字（fail closed），避免范围被悄悄放大。
 */
async function classifyKbNames(root, names) {
  const keep = new Set();
  const merged = new Set();
  for (const name of names) {
    let dir;
    try {
      dir = kbDirPath(root, name);
    } catch {
      // 名称本身无法落盘（如 "///"）：不保留，交给 prune 摘掉
      continue;
    }
    let manifest = null;
    try {
      manifest = await tryReadManifest(dir);
    } catch {
      manifest = null;
    }
    if (manifest) {
      if (manifest.mergedInto == null) keep.add(name);
      else merged.add(name);
      continue;
    }
    let exists = false;
    try {
      exists = (await stat(dir)).isDirectory();
    } catch {
      exists = false;
    }
    // 目录还在但 manifest 读不出来（损坏/权限/EIO）→ 保留名字（fail closed），不扩大范围
    if (exists) keep.add(name);
  }
  return { keep, merged };
}

/**
 * 清理过期/失效条目，只在写盘时执行。
 * TTL 只作用于 selected：none 是「本会话不启用知识库」的显式选择，过期删除会静默退回 all；
 * all 过期后解析结果仍是 all，也没有清理必要。
 * updatedAt 由工具路径在真正使用范围时续期（见 renewOnUse，24h 粒度），
 * 活跃会话的 selected 条目因此不会在 scopeTtlDays 后过期；GET 快照与系统提示只读，不续期。
 */
async function prune(root, data, { now, ttlMs }) {
  let changed = false;
  for (const [sessionId, entry] of Object.entries(data.scopes)) {
    if (isExpiredSelected(entry, now, ttlMs)) {
      delete data.scopes[sessionId];
      changed = true;
    }
  }
  if (Object.keys(data.scopes).length === 0) return changed;
  // 只有 selected 的库名需要核对磁盘；none/all 模式不该触发任何库清单读取。
  const names = new Set();
  for (const entry of Object.values(data.scopes)) {
    if (entry?.mode !== "selected" || !Array.isArray(entry.kbs)) continue;
    for (const kb of entry.kbs) if (typeof kb === "string") names.add(kb);
  }
  let keep = null;
  if (names.size > 0) {
    keep = (await classifyKbNames(root, [...names])).keep;
  }
  for (const entry of Object.values(data.scopes)) {
    if (entry.mode === "selected" && Array.isArray(entry.kbs) && keep !== null) {
      const next = entry.kbs.filter((kb) => typeof kb === "string" && keep.has(kb));
      if (next.length !== entry.kbs.length) {
        entry.kbs = next;
        changed = true;
      }
    }
    // none 的契约是 kbs=[]：手工写进来的库名不应留在磁盘上。
    if (entry.mode === "none" && (!Array.isArray(entry.kbs) || entry.kbs.length > 0)) {
      entry.kbs = [];
      changed = true;
    }
    // selected 的库全部消失（删除/归档/合并/手工改成空表）时写成 none：
    // 空 selected 曾经等价 all，会被静默放大成「全部库」。
    if (entry.mode === "selected" && (!Array.isArray(entry.kbs) || entry.kbs.length === 0)) {
      entry.mode = "none";
      entry.kbs = [];
      changed = true;
    }
  }
  return changed;
}

/**
 * 工具路径续期：会话自己的条目超过 24h（或 updatedAt 缺失/非法）时刷新一次。
 * 先续期再 prune，活跃会话即使 40 天没改范围也不会被 TTL 摘掉；
 * snapshot=false（GET）与系统提示的同步读不续期。
 */
function renewOnUse(data, { session, snapshot, now }) {
  if (!snapshot) return false;
  const entry = data.scopes[session];
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const updatedAt = Date.parse(String(entry.updatedAt ?? ""));
  if (Number.isFinite(updatedAt) && now - updatedAt <= RENEW_AFTER_MS) return false;
  entry.updatedAt = new Date(now).toISOString();
  return true;
}

/**
 * 解析会话范围：清理过期/失效条目；子会话无条目时按父条目落一份快照（snapshot=true）。
 * snapshot=false 供 GET 使用：显示父范围但不写子条目。
 */
export async function resolveScope(root, { sessionId, parentSession, ttlDays = 30, snapshot = true } = {}) {
  const session = normalizeSessionId(sessionId);
  if (!session) return { ...ALL_SCOPE };
  const ttlMs = Number.isFinite(ttlDays) && ttlDays > 0 ? ttlDays * 86400000 : 0;
  const now = Date.now();
  const parent = normalizeSessionId(parentSession);
  let result = null;
  try {
    await mutateScopes(root, async (data) => {
      // 续期必须发生在 prune 之前，否则 40 天未改范围但一直使用工具的会话会被误删。
      let changed = renewOnUse(data, { session, snapshot, now });
      changed = (await prune(root, data, { now, ttlMs })) || changed;
      const own = normalizeScope(data.scopes[session]);
      if (own) {
        result = { ...own, stored: true };
        return changed;
      }
      if (snapshot && parent) {
        const parentScope = normalizeScope(data.scopes[parent]);
        if (parentScope) {
          data.scopes[session] = {
            mode: parentScope.mode,
            kbs: [...parentScope.kbs],
            updatedAt: new Date(now).toISOString(),
            inheritedFrom: parent,
          };
          result = { ...parentScope, inheritedFrom: parent, stored: true };
          return true;
        }
      }
      if (!snapshot && parent) {
        const parentScope = normalizeScope(data.scopes[parent]);
        if (parentScope) result = { ...parentScope, inheritedFrom: parent, stored: false };
      }
      return changed;
    });
  } catch (error) {
    // 只读磁盘/权限不足：退化为只读解析，不阻塞工具调用（M1 §6.5 的降级策略）；每个 root 只告警一次。
    const key = scopeFilePath(root);
    if (!warnedRoots.has(key)) {
      warnedRoots.add(key);
      console.warn("[kb-scope] 范围快照写入失败，按只读解析临时生效：", String(error?.message ?? error));
    }
    const data = await readScopes(root).catch(() => ({ scopes: {} }));
    result = lookupScope(data.scopes, session, parent);
  }
  return result ?? { ...ALL_SCOPE };
}

async function archivedKbNames(root) {
  const entries = await listTrash(root).catch(() => []);
  return new Set(entries.map((entry) => entry.name));
}

/** 写入一个会话的显式范围（胶囊 PUT）。 */
export async function setScope(root, { sessionId, mode, kbs }) {
  const session = normalizeSessionId(sessionId);
  if (!session) throw new ScopeError("会话标识无效（session 必须是 1–200 字符、无控制字符）", "SCOPE_INVALID");
  if (mode !== "all" && mode !== "selected" && mode !== "none") {
    throw new ScopeError("范围模式无效（mode 必须是 all、selected 或 none）", "SCOPE_INVALID");
  }
  if (kbs !== undefined && !Array.isArray(kbs)) {
    throw new ScopeError("kbs 必须是数组", "SCOPE_INVALID");
  }
  const wantedNames = Array.isArray(kbs) ? kbs : [];
  for (const kb of wantedNames) {
    if (typeof kb !== "string") {
      throw new ScopeError("知识库名称必须是字符串", "SCOPE_INVALID");
    }
  }
  // none 模式忽略随请求带来的 kbs（包括已归档/不存在的名字），只存空表。
  let wanted;
  if (mode === "none") {
    wanted = [];
  } else {
    try {
      wanted = mode === "all" ? [] : [...new Set(wantedNames.map((kb) => sanitizeKbName(kb)))];
    } catch (error) {
      throw new ScopeError(`知识库名称无效: ${String(error?.message ?? error)}`, "SCOPE_INVALID");
    }
  }
  if (wanted.length > MAX_SCOPE_KBS) throw new ScopeError(`一次最多选择 ${MAX_SCOPE_KBS} 个知识库`, "SCOPE_INVALID");
  // 选择入口严格校验：只有清单可读且未合并的现存库才可选；fail-closed 只用于 prune。
  let archived = null;
  for (const name of wanted) {
    let manifest = null;
    try {
      manifest = await tryReadManifest(kbDirPath(root, name));
    } catch {
      manifest = null;
    }
    if (manifest) {
      if (manifest.mergedInto == null) continue;
      throw new ScopeError(`知识库已归档: ${name}`, "KB_ARCHIVED");
    }
    if (archived === null) archived = await archivedKbNames(root);
    if (archived.has(name)) throw new ScopeError(`知识库已归档: ${name}`, "KB_ARCHIVED");
    throw new ScopeError(`知识库不存在: ${name}`, "KB_NOT_FOUND");
  }
  // 空 selected 落盘成 none：服务端不再把「一个都没选」解释为「全部」。
  const effective = mode === "all" ? "all" : mode === "selected" && wanted.length > 0 ? "selected" : "none";
  try {
    await mutateScopes(root, (data) => {
      data.scopes[session] = {
        mode: effective,
        kbs: effective === "selected" ? wanted : [],
        updatedAt: new Date().toISOString(),
        inheritedFrom: null,
      };
      return true;
    });
  } catch (error) {
    if (error?.code === "SCOPE_UNUSABLE") {
      throw new ScopeError(
        "范围文件 .scopes.json 已损坏或过大，无法保存；请备份后删除该文件再重试",
        "SCOPE_WRITE_FAILED",
        { cause: String(error?.message ?? error) }
      );
    }
    throw new ScopeError("范围保存失败，请重试", "SCOPE_WRITE_FAILED", { cause: String(error?.message ?? error) });
  }
  return { mode: effective, kbs: effective === "selected" ? wanted : [], inheritedFrom: null, stored: true };
}

function outOfScopeMessage(scope, requested) {
  return `本会话的知识库范围是「${scope.kbs.join("、")}」，不包含「${requested}」。\n如需使用，请在输入框旁的知识库选择器里调整范围。`;
}

/** none 模式统一拒绝入口：任何工具在读取/检索任何库之前都必须先过这道门。 */
export function assertScopeEnabled(scope) {
  if (scope?.mode === "none") throw new ScopeError(KB_DISABLED_MESSAGE, KB_DISABLED);
  return scope;
}

export function assertInScope(scope, name) {
  assertScopeEnabled(scope);
  if (scope.mode !== "selected") return name;
  if (scope.kbs.includes(name)) return name;
  throw new ScopeError(outOfScopeMessage(scope, name), OUT_OF_SCOPE, { scope: [...scope.kbs], requested: name });
}

export async function resolveExecScope(exec, { kbRoot, ttlDays }) {
  const session = exec?.agent?.session;
  return resolveScope(kbRoot, {
    sessionId: session?.id,
    parentSession: session?.header?.parentSession,
    ttlDays,
  });
}

const DOC_ID_SHAPE = /^[0-9a-f]{6,40}$/i;

/**
 * 「知识库不存在」错误：顺带查这个字符串是不是别的库里的 docId / 标题。
 * 最常见的误用是把 docId 当 kb 传（kb_read(kb="4e2ba2296648")），
 * 与其让调用方拿到一句干巴巴的“不存在”，不如直接告诉他正确的写法。
 */
async function kbMissingError(kbRoot, requested) {
  let entries = [];
  try {
    entries = await listKbs(kbRoot);
  } catch {
    entries = [];
  }
  const names = entries.map((entry) => entry.dir ?? entry.name);
  const looksLikeId = DOC_ID_SHAPE.test(requested);
  const lower = requested.toLowerCase();
  let hit = null;
  for (const entry of entries) {
    const kbName = entry.dir ?? entry.name;
    const manifest = await tryReadManifest(kbDirPath(kbRoot, kbName));
    if (!manifest) continue;
    const docs = manifest.docs ?? [];
    const byId = docs.find((doc) => doc.id === requested);
    const byIdPrefix = byId || !looksLikeId ? null : docs.find((doc) => String(doc.id ?? "").startsWith(lower));
    const byTitle = byId || byIdPrefix ? null : docs.find((doc) => String(doc.title ?? "").toLowerCase() === lower);
    const match = byId ?? byIdPrefix ?? byTitle;
    if (match) {
      hit = { kb: kbName, id: match.id, title: match.title, kind: byTitle ? "title" : "id" };
      break;
    }
  }
  const available = names.length > 0
    ? `当前已有：${names.join("、")}`
    : "当前还没有任何知识库（用 kb_import 导入资料会自动创建）";
  const hint = hit
    ? `「${requested}」是知识库「${hit.kb}」里的文档${hit.kind === "title" ? "标题" : " id"}（${hit.title}）；正确写法是 kb="${hit.kb}"、doc="${hit.id}"。`
    : "";
  return new ScopeError(
    `知识库「${requested}」不存在（该库目录下没有 kb.json），本次调用没有创建任何目录。${hint}${available}。新建知识库请用 kb_import 导入第一份资料，或在工作台点「新建知识库」。`,
    "KB_NOT_FOUND",
    { requested, available: names, ...(hit ? { kb: hit.kb, docId: hit.id } : {}) }
  );
}

/**
 * 解析出来的库必须真实存在：读工具绝不能因为名字写错就顺手建一个空库。
 * 建库只有两条路——kb_import（allowMissing: true）与工作台「新建知识库」。
 */
export async function assertKbExists(kbRoot, name) {
  const dir = kbDirPath(kbRoot, name);
  // 只看文件在不在：解析清单是调用方的事（大库清单很大，这里不该重复解析）。
  if (hasManifest(dir)) return name;
  throw await kbMissingError(kbRoot, name);
}

/**
 * 解析出唯一目标库（doc/single/std/kbAdmin 之外的策略）。
 * policy: "single"（默认）| "std"（默认库为「标准」）| "kbAdmin"（与 single 相同）
 * allowMissing: 只有真正会建库的入口（kb_import）才传 true，其余工具要求库已存在。
 */
export async function resolveSingleKb(exec, requestedKb, { kbRoot, defaultKb, ttlDays }, { policy = "single", allowMissing = false } = {}) {
  if (!POLICIES.has(policy)) throw new TypeError(`unknown scope policy: ${policy}`);
  const scope = await resolveExecScope(exec, { kbRoot, ttlDays });
  assertScopeEnabled(scope);
  // 只有「名字来自用户/会话范围」时才发现性校验；defaultKb 兜底保持旧行为
  //（默认库可以被懒创建，工具自己会在缺库时给出更具体的提示）。
  const done = async (name, { mustExist = true } = {}) => {
    const kb = sanitizeKbName(name);
    if (mustExist && !allowMissing) await assertKbExists(kbRoot, kb);
    return { scope, kb };
  };
  const hasRequest = typeof requestedKb === "string" && requestedKb.trim() !== "";
  if (hasRequest) {
    const kb = sanitizeKbName(requestedKb);
    return done(assertInScope(scope, kb));
  }
  if (scope.mode !== "selected") return done(policy === "std" ? "标准" : defaultKb, { mustExist: false });
  if (policy === "std") return done(assertInScope(scope, "标准"));
  if (scope.kbs.length === 0) return done(defaultKb);
  if (scope.kbs.length === 1) return done(scope.kbs[0]);
  throw new ScopeError(
    `本会话范围有 ${scope.kbs.length} 个知识库，请用 kb 参数指定一个：${scope.kbs.join("、")}`,
    KB_REQUIRED,
    { scope: [...scope.kbs] }
  );
}

/** 单库内按 resolveDoc 的优先级挑候选（跨库解析复用）；includeDeleted 用于恢复/历史/永久删除。 */
function rankDocMatches(manifest, ref, { includeDeleted = false } = {}) {
  const text = String(ref ?? "").trim();
  const docs = (manifest.docs ?? []).filter((doc) => includeDeleted || !isDeleted(doc));
  const byId = docs.filter((doc) => doc.id === text);
  if (byId.length === 1) return { exact: true, matches: byId };
  const byPrefix = docs.filter((doc) => doc.id.startsWith(text));
  if (byPrefix.length > 0) return { exact: false, matches: byPrefix };
  const lower = text.toLowerCase();
  const byTitle = docs.filter((doc) => String(doc.title ?? "").toLowerCase() === lower);
  if (byTitle.length > 0) return { exact: true, matches: byTitle };
  return { exact: false, matches: docs.filter((doc) => String(doc.title ?? "").toLowerCase().includes(lower)) };
}

/**
 * doc 类工具的入口：显式 kb 必须在范围内；省略时 selected 且多库 → 跨库解析。
 * 跨库命中是「池化」比较的：任一库的精确 id/标题命中压过另一库的 id 前缀命中。
 * includeDeleted=true 时跨库解析也扫描软删除文档（kb_restore / kb_history / 永久删除用）。
 * 返回 { scope, kb, doc? }；doc 仅在唯一命中时给出。调用方应回显解析出的 { kb, docId }，
 * 并让后续操作带上 kb，避免再次解析产生歧义。
 */
export async function resolveDocTarget(exec, requestedKb, docRef, { kbRoot, defaultKb, ttlDays, includeDeleted = false }) {
  const scope = await resolveExecScope(exec, { kbRoot, ttlDays });
  assertScopeEnabled(scope);
  if (String(docRef ?? "").trim() === "") throw new Error("请提供文档名称或 id");
  const hasRequest = typeof requestedKb === "string" && requestedKb.trim() !== "";
  if (hasRequest) {
    const kb = sanitizeKbName(requestedKb);
    return { scope, kb: await assertKbExists(kbRoot, assertInScope(scope, kb)) };
  }
  const virtual = VIRTUAL_DOCS.has(String(docRef ?? "").trim().toLowerCase());
  if (scope.mode === "all" && !virtual) {
    // 「全部」模式原先直接落到 defaultKb；如果文档其实在另一个库里，会报“默认库没找到”。
    // 先查默认库，未命中/不唯一时再跨所有库解析；这样 kb_read/kb_view 省略 kb 也能找到唯一文档。
    const defaultName = sanitizeKbName(defaultKb);
    const defaultManifest = await tryReadManifest(kbDirPath(kbRoot, defaultName));
    const allHits = [];
    if (defaultManifest) {
      const { exact, matches } = rankDocMatches(defaultManifest, docRef, { includeDeleted });
      for (const doc of matches) allHits.push({ kb: defaultName, doc, exact });
    }
    for (const k of await listKbs(kbRoot)) {
      const name = k.dir ?? k.name;
      if (name === defaultName) continue;
      const manifest = await tryReadManifest(kbDirPath(kbRoot, name));
      if (!manifest) continue;
      const { exact, matches } = rankDocMatches(manifest, docRef, { includeDeleted });
      for (const doc of matches) allHits.push({ kb: name, doc, exact });
    }
    const exactHits = allHits.filter((hit) => hit.exact);
    const hits = exactHits.length > 0 ? exactHits : allHits;
    if (hits.length === 1) return { scope, kb: hits[0].kb, doc: hits[0].doc };
    const names = (await listKbs(kbRoot)).map((k) => k.dir ?? k.name);
    if (hits.length === 0) {
      throw new ScopeError(
        `当前是「全部知识库」范围（${names.join("、")}），「${docRef}」在默认库「${defaultName}」和其他库都没有找到；请用 kb 参数指定库，或先用 kb_list 查看。`,
        "KB_NOT_FOUND",
        { scope: names, requested: docRef, defaultKb: defaultName }
      );
    }
    const candidates = hits.slice(0, 6).map((hit) => `${hit.kb}/${hit.doc.id}（${hit.doc.title}）`).join("，");
    throw new ScopeError(
      `「${docRef}」在「全部知识库」范围命中多个文档，请用 kb 参数指定库：${candidates}${hits.length > 6 ? " …" : ""}`,
      "KB_AMBIGUOUS",
      { scope: names, requested: docRef, matches: hits.slice(0, 6).map((hit) => ({ kb: hit.kb, docId: hit.doc.id, title: hit.doc.title })) }
    );
  }
  if (scope.mode !== "selected") return { scope, kb: await assertKbExists(kbRoot, sanitizeKbName(defaultKb)) };
  if (virtual || scope.kbs.length <= 1) {
    if (scope.kbs.length === 1) return { scope, kb: await assertKbExists(kbRoot, sanitizeKbName(scope.kbs[0])) };
    if (scope.kbs.length === 0) return { scope, kb: await assertKbExists(kbRoot, sanitizeKbName(defaultKb)) };
    throw new ScopeError(
      `本会话范围有 ${scope.kbs.length} 个知识库；「${docRef}」是库级维护文件（schema/index/log），请用 kb 参数指定一个：${scope.kbs.join("、")}`,
      KB_REQUIRED,
      { scope: [...scope.kbs] }
    );
  }
  const exactHits = [];
  const fuzzyHits = [];
  for (const kb of scope.kbs) {
    const manifest = await tryReadManifest(kbDirPath(kbRoot, kb));
    if (!manifest) continue;
    const { exact, matches } = rankDocMatches(manifest, docRef, { includeDeleted });
    for (const doc of matches) (exact ? exactHits : fuzzyHits).push({ kb, doc });
  }
  const hits = exactHits.length > 0 ? exactHits : fuzzyHits;
  if (hits.length === 1) return { scope, kb: hits[0].kb, doc: hits[0].doc };
  if (hits.length === 0) {
    throw new ScopeError(
      `本会话范围（${scope.kbs.join("、")}）里没有找到「${docRef}」（用 kb_list 查看文档列表）`,
      "KB_NOT_FOUND",
      { scope: [...scope.kbs], requested: docRef }
    );
  }
  const candidates = hits.slice(0, 6).map((hit) => `${hit.kb}/${hit.doc.id}（${hit.doc.title}）`).join("，");
  throw new ScopeError(
    `「${docRef}」在本会话范围内命中多个文档，请指定 kb 或用更精确的标题/id：${candidates}${hits.length > 6 ? " …" : ""}`,
    "KB_AMBIGUOUS",
    { scope: [...scope.kbs], requested: docRef, matches: hits.slice(0, 6).map((hit) => ({ kb: hit.kb, docId: hit.doc.id, title: hit.doc.title })) }
  );
}
