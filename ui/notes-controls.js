/**
 * 知识页 / 维护页页签的列表内检索：只过滤已载入的列表项（标题、来源文档名、
 * 标准号、摘要）。不触发网络请求；输入防抖、输入法安全、Enter 立即过滤。
 */
export const NOTES_SEARCH_DELAY = 180;

export function attachNotesControls({
  app,
  state,
  rerender,
  timers = {},
  delay = NOTES_SEARCH_DELAY,
} = {}) {
  const setTimer = timers?.set ?? setTimeout;
  const clearTimer = timers?.clear ?? clearTimeout;
  const input = app?.querySelector?.("[data-notes-query]") ?? null;
  const clear = app?.querySelector?.("[data-notes-clear]") ?? null;
  const bindings = [];
  let timer = null;
  let composing = false;

  function on(target, type, handler) {
    if (!target?.addEventListener) return;
    target.addEventListener(type, handler);
    bindings.push({ target, type, handler });
  }

  function cancel() {
    if (timer === null) return;
    clearTimer(timer);
    timer = null;
  }

  function focusInput() {
    const next = app?.querySelector?.("[data-notes-query]") ?? null;
    if (!next) return;
    next.focus?.();
    if (typeof next.setSelectionRange === "function") {
      const length = String(next.value ?? "").length;
      next.setSelectionRange(length, length);
    }
  }

  function apply(focus = false) {
    cancel();
    const value = String(input?.value ?? "");
    if (!state.notes) state.notes = {};
    state.notes.query = value;
    rerender?.();
    if (focus) focusInput();
  }

  if (input) {
    on(input, "compositionstart", () => {
      composing = true;
      cancel();
    });
    on(input, "compositionend", () => {
      composing = false;
      apply(true);
    });
    on(input, "input", (event) => {
      const value = String(input.value ?? "");
      if (!state.notes) state.notes = {};
      state.notes.query = value;
      if (composing || event?.isComposing === true) return;
      cancel();
      timer = setTimer(() => {
        timer = null;
        apply(true);
      }, delay);
    });
    on(input, "keydown", (event) => {
      if (event?.key !== "Enter" || composing || event?.isComposing === true) return;
      event.preventDefault?.();
      apply(true);
    });
  }
  if (clear) {
    on(clear, "click", () => {
      if (!state.notes) state.notes = {};
      state.notes.query = "";
      if (input) input.value = "";
      apply(true);
    });
  }

  return {
    detach() {
      cancel();
      for (const { target, type, handler } of bindings) {
        target.removeEventListener?.(type, handler);
      }
      bindings.length = 0;
    },
  };
}
