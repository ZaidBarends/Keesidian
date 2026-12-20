// Floating formatting toolbar shown above (or, on touch, below) a non-empty selection.
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { HIGHLIGHT_COLORS, highlight, insertLink, toggleWrap, type HighlightColor } from './commands';
import { isPointerDown, pointerChanged } from './pointer';

interface Btn { label: string; aria: string; cls?: string; run(view: EditorView): void; }

const BUTTONS: Btn[] = [
  { label: 'B', aria: 'Bold', cls: 'k-tb-bold', run: v => toggleWrap(v, '**') },
  { label: 'I', aria: 'Italic', cls: 'k-tb-italic', run: v => toggleWrap(v, '*') },
  { label: 'S', aria: 'Strikethrough', cls: 'k-tb-strike', run: v => toggleWrap(v, '~~') },
  { label: '</>', aria: 'Code', cls: 'k-tb-code', run: v => toggleWrap(v, '`') },
  { label: '[[ ]]', aria: 'Internal link', run: v => insertLink(v, true) },
  { label: '🔗', aria: 'Link', run: v => insertLink(v, false) },
];

class SelectionToolbar {
  dom: HTMLElement;
  private measure = { key: {} };
  private visible = false;
  constructor(readonly view: EditorView) {
    this.dom = document.createElement('div');
    this.dom.className = 'k-selection-toolbar';
    this.dom.setAttribute('role', 'toolbar');
    this.dom.style.display = 'none';
    const keep = (e: Event) => e.preventDefault(); // never steal focus / collapse the selection
    this.dom.addEventListener('mousedown', keep);
    this.dom.addEventListener('touchstart', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); }, { passive: false });
    for (const b of BUTTONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'k-tb-btn clickable-icon ' + (b.cls ?? '');
      btn.textContent = b.label;
      btn.setAttribute('aria-label', b.aria);
      btn.addEventListener('click', e => { e.preventDefault(); b.run(view); this.schedule(); });
      this.dom.appendChild(btn);
    }
    const sep = document.createElement('span');
    sep.className = 'k-tb-sep';
    this.dom.appendChild(sep);
    const hl = document.createElement('button');
    hl.type = 'button';
    hl.className = 'k-tb-btn clickable-icon k-tb-highlight';
    hl.textContent = 'H';
    hl.setAttribute('aria-label', 'Highlight');
    hl.addEventListener('click', e => { e.preventDefault(); highlight(view, 'yellow'); this.schedule(); });
    this.dom.appendChild(hl);
    for (const c of HIGHLIGHT_COLORS) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = `k-tb-color k-tb-color-${c}`;
      dot.setAttribute('aria-label', `Highlight ${c}`);
      dot.addEventListener('click', e => { e.preventDefault(); highlight(view, c as HighlightColor); this.schedule(); });
      this.dom.appendChild(dot);
    }
    view.dom.appendChild(this.dom);
  }

  update(u: ViewUpdate) {
    if (u.selectionSet || u.docChanged || u.focusChanged || u.geometryChanged || u.viewportChanged || u.transactions.some(pointerChanged)) this.schedule();
  }

  schedule() {
    this.view.requestMeasure({
      key: this.measure,
      read: view => {
        const sel = view.state.selection.main;
        // while dragging, the toolbar would float over the text being selected (and under the pointer)
        if (isPointerDown(view)) return null;
        if (sel.empty || (!view.hasFocus && !this.dom.matches(':hover') && !this.visible)) return null;
        if (!view.hasFocus && !this.dom.matches(':hover')) return null;
        if (sel.to - sel.from > 20000) return null;
        const a = view.coordsAtPos(sel.from), b = view.coordsAtPos(sel.to);
        if (!a || !b) return null;
        const host = view.dom.getBoundingClientRect();
        const w = this.dom.offsetWidth || 260, h = this.dom.offsetHeight || 36;
        const touch = window.matchMedia?.('(pointer: coarse)').matches;
        const top = Math.min(a.top, b.top), bottom = Math.max(a.bottom, b.bottom);
        const cx = a.top === b.top ? (a.left + b.left) / 2 : Math.min(a.left, b.left) + 40;
        let y = touch ? bottom + 28 : top - h - 8;
        if (y < host.top + 2) y = bottom + (touch ? 28 : 8);
        const x = Math.max(host.left + 4, Math.min(cx - w / 2, host.right - w - 4));
        return { x: x - host.left, y: y - host.top };
      },
      write: pos => {
        if (!pos) { this.dom.style.display = 'none'; this.visible = false; return; }
        this.dom.style.display = '';
        this.dom.style.left = pos.x + 'px';
        this.dom.style.top = pos.y + 'px';
        this.visible = true;
      },
    });
  }

  destroy() { this.dom.remove(); }
}

export const selectionToolbar = ViewPlugin.fromClass(SelectionToolbar);
