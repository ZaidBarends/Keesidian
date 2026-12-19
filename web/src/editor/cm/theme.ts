// Code-block token classes (Obsidian/CodeMirror 5 style names so community themes can color them).
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tagHighlighter, tags as t } from '@lezer/highlight';

const hl = tagHighlighter([
  { tag: t.keyword, class: 'cm-keyword' },
  { tag: [t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword], class: 'cm-keyword' },
  { tag: [t.atom, t.bool, t.null, t.self], class: 'cm-atom' },
  { tag: t.number, class: 'cm-number' },
  { tag: [t.definition(t.variableName), t.definition(t.propertyName), t.definition(t.function(t.variableName))], class: 'cm-def' },
  { tag: [t.variableName, t.name], class: 'cm-variable' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], class: 'cm-variable cm-function' },
  { tag: [t.propertyName, t.attributeName], class: 'cm-property' },
  { tag: [t.operator, t.compareOperator, t.logicOperator, t.arithmeticOperator, t.updateOperator, t.derefOperator], class: 'cm-operator' },
  { tag: [t.lineComment, t.blockComment, t.docComment], class: 'cm-comment' },
  { tag: [t.string, t.character], class: 'cm-string' },
  { tag: [t.special(t.string), t.regexp, t.escape], class: 'cm-string-2' },
  { tag: [t.meta, t.documentMeta, t.annotation], class: 'cm-meta' },
  { tag: [t.typeName, t.className, t.namespace], class: 'cm-type' },
  { tag: t.tagName, class: 'cm-tag' },
  { tag: [t.bracket, t.paren, t.brace, t.squareBracket, t.angleBracket], class: 'cm-bracket' },
  { tag: t.invalid, class: 'cm-error' },
  { tag: t.standard(t.variableName), class: 'cm-builtin' },
  { tag: t.labelName, class: 'cm-qualifier' },
]);

export const codeHighlighting = syntaxHighlighting(hl as unknown as HighlightStyle);
