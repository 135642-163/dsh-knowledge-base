/** 知识库类型选项（与 lib/kb-type.js 的枚举保持一致）。 */
export const KB_TYPE_OPTIONS = [
  { value: "", label: "未分类" },
  { value: "标准规范类", label: "标准规范类" },
  { value: "书籍手册类", label: "书籍手册类" },
  { value: "专题资料类", label: "专题资料类" },
  { value: "公文制度类", label: "公文制度类" },
];

/** 与 lib/knowledge-policy-templates.js 的 POLICY_VERSION 保持一致（仅用于提示）。 */
export const KB_POLICY_VERSION = "1.0";

const VALUES = new Set(KB_TYPE_OPTIONS.map((item) => item.value).filter(Boolean));

export function kbTypeOf(kb) {
  const value = String(kb?.kbType ?? "").trim();
  return VALUES.has(value) ? value : "";
}

export function kbTypeLabel(kb) {
  return kbTypeOf(kb) || "未分类";
}

export function isStandardKb(kb) {
  return kbTypeOf(kb) === "标准规范类";
}
