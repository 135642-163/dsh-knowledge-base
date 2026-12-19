/**
 * 笔记的页面角色：知识页 vs 维护页。
 *
 * 原文由 `type !== "note"` 判定；笔记用显式 `noteRole` 判定，缺省按知识页处理，
 * 避免旧清单/新写入的笔记在界面里消失。维护页应显式写 `noteRole: "maintenance"`。
 */
export const NOTE_ROLES = Object.freeze(["knowledge", "maintenance"]);

export function normalizeNoteRole(value) {
  const role = String(value ?? "").trim().toLowerCase();
  return NOTE_ROLES.includes(role) ? role : "";
}

/** 任一文档的界面角色：source | knowledge | maintenance。 */
export function noteRoleOf(doc) {
  if (!doc || doc.type !== "note") return "source";
  return doc.noteRole === "maintenance" ? "maintenance" : "knowledge";
}

export function noteRoleLabel(role) {
  if (role === "knowledge") return "知识页";
  if (role === "maintenance") return "维护页";
  if (role === "source") return "原文";
  return "笔记";
}
