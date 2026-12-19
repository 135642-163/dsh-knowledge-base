/**
 * 本库知识页策略（knowledgePolicy）的规范化与基础模板复制。
 * 只写单个库的 kb.json；基础模板在 knowledge-policy-templates.js，独立于任何库。
 */
import { normalizeKbType } from "./kb-type.js";
import { BASE_KNOWLEDGE_POLICIES, POLICY_VERSION } from "./knowledge-policy-templates.js";

export const KNOWLEDGE_POLICY_MAX_CHARS = 32 * 1024;

/** 新建/恢复时从当前类型的只读模板复制一份。 */
export function baseKnowledgePolicy(kbType, now = new Date().toISOString()) {
  const type = normalizeKbType(kbType);
  const template = type ? BASE_KNOWLEDGE_POLICIES[type] : null;
  if (!template) return null;
  return {
    baseType: type,
    baseVersion: template.version,
    customized: false,
    updatedAt: now,
    text: template.text,
  };
}

/** 从 kb.json 读回的旧/新对象归一；不自动升版、不改已有自定义文本。 */
export function normalizeKnowledgePolicy(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const baseType = normalizeKbType(raw.baseType);
  if (!baseType) return null;
  const baseVersion = String(raw.baseVersion ?? "").trim() || POLICY_VERSION;
  const template = BASE_KNOWLEDGE_POLICIES[baseType];
  const text = typeof raw.text === "string" && raw.text.trim() !== ""
    ? raw.text.slice(0, KNOWLEDGE_POLICY_MAX_CHARS)
    : (template?.text ?? "");
  if (text.trim() === "") return null;
  return {
    baseType,
    baseVersion,
    customized: raw.customized === true,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
    text,
  };
}

/** 保存本库策略文本；和当前基础模板一致时自动视为未自定义。 */
export function customizedKnowledgePolicy(policy, text, now = new Date().toISOString()) {
  const current = normalizeKnowledgePolicy(policy);
  if (!current) return null;
  const nextText = String(text ?? "");
  if (nextText.trim() === "") throw new Error("知识页策略不能为空");
  if (nextText.length > KNOWLEDGE_POLICY_MAX_CHARS) throw new Error("知识页策略过长");
  const template = BASE_KNOWLEDGE_POLICIES[current.baseType];
  return {
    ...current,
    text: nextText,
    customized: nextText.trim() !== (template?.text ?? "").trim(),
    updatedAt: now,
  };
}
