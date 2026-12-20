// Assembles the CodeMirror extension set for a markdown note.
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, drawSelection, dropCursor, highlightActiveLine, keymap, lineNumbers } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { indentUnit, bracketMatching } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import type { AppConfig } from '../../contract';
import { blockWidgets } from './blocks';
import { livePreview, sourceSyntax } from './livePreview';
import { codeHighlighting } from './theme';
import { commentField, editorCtx, fmSourceField } from './state';
import { foldingExtension } from './folding';
import { linkInteractions, pasteAndDrop, wrapSelectionInput } from './interactions';
import { wikiAutocomplete } from './autocomplete';
import { openFind, searchExtension } from './searchPanel';
import { selectionToolbar } from './toolbar';
import { highlight, insertLink, shiftTab, tabIndent, toggleTaskDone, toggleWrap } from './commands';
import { pointerGate } from './pointer';

export const modeCompartment = new Compartment();
export const configCompartment = new Compartment();

/** Extensions that differ between Live Preview and Source mode. */
export function modeExtensions(live: boolean): Extension {
  return live ? [blockWidgets(true), livePreview] : [blockWidgets(false), sourceSyntax];
}

export function configExtensions(cfg: Partial<AppConfig>): Extension {
  const tab = Math.max(1, Math.min(16, Number(cfg.tabSize) || 4));
  return [
    cfg.showLineNumber ? lineNumbers() : [],
    EditorState.tabSize.of(tab),
    indentUnit.of(cfg.useTab === false ? ' '.repeat(tab) : '\t'),
    EditorView.contentAttributes.of({
      spellcheck: cfg.spellcheck === false ? 'false' : 'true',
      autocorrect: 'on',
      autocapitalize: 'sentences',
    }),
  ];
}

const mod = (k: string) => `Mod-${k}`;
const stop = <T extends { key: string; run: (v: EditorView) => boolean }>(b: T) => ({ ...b, preventDefault: true, stopPropagation: true });

export function editorKeymap(): Extension {
  return Prec.high(keymap.of([
    stop({ key: mod('b'), run: v => toggleWrap(v, '**') }),
    stop({ key: mod('i'), run: v => toggleWrap(v, '*') }),
    stop({ key: mod('k'), run: v => insertLink(v, false) }),
    stop({ key: mod('Shift-h'), run: v => highlight(v, 'yellow') }),
    stop({ key: mod('Shift-x'), run: v => toggleWrap(v, '~~') }),
    stop({ key: mod('Enter'), run: v => toggleTaskDone(v) }),
    stop({ key: mod('/'), run: v => toggleWrap(v, '%%') }),
    stop({ key: mod('f'), run: v => { openFind(v, false); return true; } }),
    stop({ key: mod('h'), run: v => { openFind(v, true); return true; } }),
    { key: 'Tab', run: tabIndent, preventDefault: true },
    { key: 'Shift-Tab', run: shiftTab, preventDefault: true },
  ]));
}

export interface ExtensionOptions {
  path: string;
  live: boolean;
  config: Partial<AppConfig>;
  getMode: () => 'live' | 'source';
  extra: Extension[];
}

export function buildExtensions(o: ExtensionOptions): Extension[] {
  return [
    editorCtx.of({ path: o.path }),
    fmSourceField,
    commentField,
    pointerGate,
    history(),
    drawSelection(),
    dropCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    bracketMatching(),
    EditorState.allowMultipleSelections.of(true),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: true }),
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ['(', '[', '{', '"'], before: ')]}:;>,.!? \n\t' } }]),
    closeBrackets(),
    codeHighlighting,
    wikiAutocomplete,
    foldingExtension(),
    searchExtension(),
    selectionToolbar,
    linkInteractions(o.getMode),
    pasteAndDrop,
    wrapSelectionInput,
    editorKeymap(),
    keymap.of([...closeBracketsKeymap, ...searchKeymap.filter(k => k.key !== 'Mod-f' && k.key !== 'Mod-h'), ...historyKeymap, ...defaultKeymap]),
    modeCompartment.of(modeExtensions(o.live)),
    configCompartment.of(configExtensions(o.config)),
    ...o.extra,
  ];
}
