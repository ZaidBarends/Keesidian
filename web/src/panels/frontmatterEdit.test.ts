// Run from web/: ../server/node_modules/.bin/tsx src/panels/frontmatterEdit.test.ts
import { editFrontmatter, splitFrontmatter, inferType, convertValue } from './frontmatterEdit';
declare const process: { exit(code: number): never };
let failed = 0;
const eq = (a: unknown, b: unknown, n: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) { failed++; console.error('FAIL', n, JSON.stringify(a), '!=', JSON.stringify(b)); } else console.log('ok  ', n); };

const note = '---\n# keep me\ntitle: Hello\ntags:\n  - a\n  - b\n---\n\nBody text\n';
eq(splitFrontmatter(note).body, '\nBody text\n', 'split body');
eq(editFrontmatter(note, d => d.set('title', 'Changed')), '---\n# keep me\ntitle: Changed\ntags:\n  - a\n  - b\n---\n\nBody text\n', 'edit keeps comment/order');
eq(editFrontmatter(note, d => d.set('done', true)).includes('done: true'), true, 'add key');
eq(editFrontmatter('Just body\n', d => d.set('a', 1)), '---\na: 1\n---\nJust body\n', 'create frontmatter');
eq(editFrontmatter('---\na: 1\n---\nBody\n', d => d.delete('a')), 'Body\n', 'remove last property drops block');
eq(editFrontmatter('---\r\na: 1\r\n---\r\nBody', d => d.set('b', 2)), '---\r\na: 1\r\nb: 2\r\n---\r\nBody', 'crlf');
eq(inferType('tags', ['x']), 'tags', 'type tags'); eq(inferType('d', '2024-01-02'), 'date', 'type date'); eq(inferType('n', 3), 'number', 'type num');
eq(convertValue('a, b', 'list'), ['a', 'b'], 'convert list'); eq(convertValue(['a', 'b'], 'text'), 'a, b', 'convert text');
let threw = false; try { editFrontmatter('---\na: [\n---\nx', () => {}); } catch { threw = true; } eq(threw, true, 'invalid yaml throws');
if (failed) { console.error(failed + ' failed'); process.exit(1); } else console.log('all frontmatter tests passed');
