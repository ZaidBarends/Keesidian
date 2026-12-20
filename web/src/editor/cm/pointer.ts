// Tracks "primary mouse button is held inside the editor".
//
// Live Preview reveals/hides markdown markup (and swaps block widgets for source) based on where the
// selection is. If that happens *while* the user is clicking or dragging, the text under the pointer
// reflows mid-gesture and the selection end jumps around. So reveal decisions and the floating
// toolbar are frozen while the pointer is down and re-evaluated once on release.
import { StateEffect, StateField, type Transaction } from '@codemirror/state';
import { EditorView, ViewPlugin } from '@codemirror/view';

export const setPointerDown = StateEffect.define<boolean>();

export const pointerDownField = StateField.define<boolean>({
  create: () => false,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setPointerDown)) v = e.value;
    return v;
  },
});

/** True when the transaction flipped the pointer state (press or release). */
export const pointerChanged = (tr: Transaction) => tr.effects.some(e => e.is(setPointerDown));

const tracker = ViewPlugin.define(view => {
  let down = false;
  const set = (v: boolean) => {
    if (down === v) return;
    down = v;
    if (!view.dom.isConnected) return;
    view.dispatch({ effects: setPointerDown.of(v) });
  };
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0 || !(e.target instanceof Node) || !view.contentDOM.contains(e.target)) return;
    set(true);
  };
  const onUp = () => set(false);
  // a mouseup outside the window / over a native drag never reaches us, so also release on stray moves
  const onMove = (e: MouseEvent) => { if (down && e.buttons === 0) set(false); };
  view.dom.addEventListener('mousedown', onDown, true);
  document.addEventListener('mouseup', onUp, true);
  document.addEventListener('dragend', onUp, true);
  document.addEventListener('drop', onUp, true);
  document.addEventListener('mousemove', onMove, true);
  window.addEventListener('blur', onUp);
  return {
    destroy() {
      down = false;
      view.dom.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('mouseup', onUp, true);
      document.removeEventListener('dragend', onUp, true);
      document.removeEventListener('drop', onUp, true);
      document.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('blur', onUp);
    },
  };
});

export const pointerGate = [pointerDownField, tracker];

export const isPointerDown = (view: EditorView) => view.state.field(pointerDownField, false) ?? false;
