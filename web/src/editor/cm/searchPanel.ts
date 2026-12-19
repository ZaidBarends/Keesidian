// Find / replace panel (Ctrl+F / Ctrl+H) built on @codemirror/search, styled with Obsidian's document-search classes.
import { EditorView, type Panel } from '@codemirror/view';
import {
  SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext,
  search, searchPanelOpen, setSearchQuery,
} from '@codemirror/search';
import type { Extension } from '@codemirror/state';

const replaceVisible = new WeakMap<EditorView, boolean>();
const panelApi = new WeakMap<EditorView, { setReplace(show: boolean): void; focus(replace: boolean): void }>();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, attrs?: Record<string, string>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function createPanel(view: EditorView): Panel {
  const q0 = getSearchQuery(view.state);
  const dom = el('div', 'document-search-container k-search-panel');
  const wrap = el('div', 'document-search');
  dom.appendChild(wrap);

  const inputRow = el('div', 'document-search-input-container');
  const find = el('input', 'document-search-input', { type: 'text', placeholder: 'Find…', 'aria-label': 'Find', 'main-field': 'true', spellcheck: 'false' });
  find.value = q0.search;
  const count = el('span', 'document-search-count');
  const btns = el('div', 'document-search-button-container');
  const mkBtn = (label: string, aria: string, cls = ''): HTMLButtonElement => { const b = el('button', 'document-search-button clickable-icon ' + cls, { type: 'button', 'aria-label': aria }); b.textContent = label; return b; };
  const prev = mkBtn('↑', 'Previous match');
  const next = mkBtn('↓', 'Next match');
  const caseBtn = mkBtn('Aa', 'Match case', 'k-toggle');
  const reBtn = mkBtn('.*', 'Use regular expression', 'k-toggle');
  const wordBtn = mkBtn('ab', 'Whole word', 'k-toggle');
  const replBtn = mkBtn('⇄', 'Toggle replace', 'k-toggle');
  const closeBtn = mkBtn('✕', 'Close');
  btns.append(prev, next, caseBtn, wordBtn, reBtn, replBtn, closeBtn);
  inputRow.append(find, count, btns);

  const replRow = el('div', 'document-replace-container');
  const repl = el('input', 'document-replace-input', { type: 'text', placeholder: 'Replace…', 'aria-label': 'Replace', spellcheck: 'false' });
  repl.value = q0.replace;
  const rBtn = mkBtn('Replace', 'Replace');
  const rAll = mkBtn('Replace all', 'Replace all');
  rBtn.className = rAll.className = 'document-replace-button';
  replRow.append(repl, rBtn, rAll);
  wrap.append(inputRow, replRow);

  let showReplace = replaceVisible.get(view) ?? false;
  const sync = () => {
    replRow.style.display = showReplace ? '' : 'none';
    replBtn.classList.toggle('is-active', showReplace);
  };
  const commit = () => {
    const cur = getSearchQuery(view.state);
    const q = new SearchQuery({
      search: find.value, replace: repl.value,
      caseSensitive: caseBtn.classList.contains('is-active'),
      regexp: reBtn.classList.contains('is-active'),
      wholeWord: wordBtn.classList.contains('is-active'),
    });
    if (!q.eq(cur)) view.dispatch({ effects: setSearchQuery.of(q) });
    updateCount();
  };
  const updateCount = () => {
    const q = getSearchQuery(view.state);
    if (!q.search || !q.valid) { count.textContent = ''; find.classList.toggle('is-invalid', !!q.search && !q.valid); return; }
    find.classList.remove('is-invalid');
    let n = 0, idx = 0;
    const sel = view.state.selection.main;
    const cursor = q.getCursor(view.state);
    for (let r = cursor.next(); !r.done; r = cursor.next()) {
      n++;
      if (r.value.from === sel.from && r.value.to === sel.to) idx = n;
      if (n > 9999) break;
    }
    count.textContent = n ? `${idx || '–'}/${n > 9999 ? '9999+' : n}` : 'No results';
  };
  caseBtn.classList.toggle('is-active', q0.caseSensitive);
  reBtn.classList.toggle('is-active', q0.regexp);
  wordBtn.classList.toggle('is-active', q0.wholeWord);
  for (const b of [caseBtn, reBtn, wordBtn]) b.addEventListener('click', () => { b.classList.toggle('is-active'); commit(); find.focus(); });
  find.addEventListener('input', commit);
  repl.addEventListener('input', commit);
  prev.addEventListener('click', () => { findPrevious(view); updateCount(); });
  next.addEventListener('click', () => { findNext(view); updateCount(); });
  closeBtn.addEventListener('click', () => { closeSearchPanel(view); view.focus(); });
  replBtn.addEventListener('click', () => { showReplace = !showReplace; replaceVisible.set(view, showReplace); sync(); });
  rBtn.addEventListener('click', () => { commit(); replaceNext(view); updateCount(); });
  rAll.addEventListener('click', () => { commit(); replaceAll(view); updateCount(); });
  dom.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); closeSearchPanel(view); view.focus(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.target === repl) { commit(); if (e.ctrlKey || e.metaKey) replaceAll(view); else replaceNext(view); }
      else { commit(); if (e.shiftKey) findPrevious(view); else findNext(view); }
      updateCount();
    } else if ((e.key === 'h' || e.key === 'H') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault(); showReplace = true; replaceVisible.set(view, true); sync(); repl.focus();
    }
  });
  sync();
  updateCount();
  panelApi.set(view, { setReplace(s) { showReplace = s; replaceVisible.set(view, s); sync(); }, focus(r) { (r ? repl : find).focus(); (r ? repl : find).select(); } });
  return {
    dom, top: true,
    mount() { find.focus(); find.select(); },
    update() { updateCount(); },
    destroy() { panelApi.delete(view); },
  };
}

export function searchExtension(): Extension {
  return search({ top: true, createPanel });
}

/** Open the find panel (optionally with the replace row). Seeds the query with the selection. */
export function openFind(view: EditorView, replace = false): void {
  const sel = view.state.selection.main;
  const seed = !sel.empty && sel.to - sel.from < 200 && !view.state.sliceDoc(sel.from, sel.to).includes('\n') ? view.state.sliceDoc(sel.from, sel.to) : '';
  replaceVisible.set(view, replace);
  if (!searchPanelOpen(view.state)) {
    if (seed) view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ ...(getSearchQuery(view.state) as unknown as { caseSensitive: boolean; regexp: boolean; wholeWord: boolean }), search: seed, replace: getSearchQuery(view.state).replace })) });
    openSearchPanel(view);
  } else if (seed) {
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: seed, replace: getSearchQuery(view.state).replace, caseSensitive: getSearchQuery(view.state).caseSensitive, regexp: getSearchQuery(view.state).regexp, wholeWord: getSearchQuery(view.state).wholeWord })) });
  }
  const api = panelApi.get(view);
  api?.setReplace(replace);
  api?.focus(replace);
}
