/**
 * 知识库类型（库级 kbType）与显示口径。
 * 四类来自知识库分类（00-知识库分类.md）；空字符串 = 未分类。
 */
export const KB_TYPES = Object.freeze(["标准规范类", "书籍手册类", "专题资料类", "公文制度类"]);

export function normalizeKbType(value) {
  const text = String(value ?? "").trim();
  return KB_TYPES.includes(text) ? text : "";
}

export function kbTypeLabel(value) {
  return normalizeKbType(value) || "未分类";
}

export function isStandardKbType(value) {
  return normalizeKbType(value) === "标准规范类";
}
