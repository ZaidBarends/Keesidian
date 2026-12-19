import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchDocs, type SearchDoc } from '../src/search.js';

const docs: SearchDoc[] = [
  { path: 'Projects/Alpha.md', name: 'Alpha.md', content: '# Alpha\nThe quick brown fox\njumps over the lazy dog #animals\nsecond section', tags: ['animals'], frontmatter: { status: 'active', tags: ['x'] } },
  { path: 'Projects/Beta.md', name: 'Beta.md', content: '# Beta\nA slow brown bear\n## Details\nfox mentioned here', tags: ['animals/bears', 'x'], frontmatter: { status: 'done' } },
  { path: 'Daily/2026-01-01.md', name: '2026-01-01.md', content: 'Nothing about animals. Fox? FOX!', tags: [], frontmatter: null },
  { path: 'Archive/old.pdf', name: 'old.pdf', content: null, tags: [], frontmatter: null },
];
const paths = (q: string) => searchDocs(q, docs).map((r) => r.path).sort();

test('terms are ANDed, case-insensitive by default', () => {
  assert.deepEqual(paths('fox brown'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('FOX'), ['Daily/2026-01-01.md', 'Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths(''), []);
});

test('"phrase", -exclude, OR, groups', () => {
  assert.deepEqual(paths('"brown fox"'), ['Projects/Alpha.md']);
  assert.deepEqual(paths('fox -bear'), ['Daily/2026-01-01.md', 'Projects/Alpha.md']);
  assert.deepEqual(paths('lazy OR bear'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('fox (lazy OR bear)'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('-fox'), ['Archive/old.pdf']);
  assert.deepEqual(paths('-(lazy OR bear) fox'), ['Daily/2026-01-01.md']);
});

test('path:, file:, content:', () => {
  assert.deepEqual(paths('path:Projects'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('path:Projects fox -path:Beta'), ['Projects/Alpha.md']);
  assert.deepEqual(paths('file:beta'), ['Projects/Beta.md']);
  assert.deepEqual(paths('file:.pdf'), ['Archive/old.pdf']);
  assert.deepEqual(paths('content:alpha'), ['Projects/Alpha.md']);
  assert.deepEqual(paths('content:old'), []);
  assert.deepEqual(paths('path:(Daily OR Archive)'), ['Archive/old.pdf', 'Daily/2026-01-01.md']);
  assert.deepEqual(paths('path:"Projects/Al"'), ['Projects/Alpha.md']);
});

test('tag:#x matches nested tags', () => {
  assert.deepEqual(paths('tag:#animals'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('tag:#animals/bears'), ['Projects/Beta.md']);
  assert.deepEqual(paths('tag:#x -tag:#animals/bears'), []);
  assert.deepEqual(paths('tag:animals fox'), ['Projects/Alpha.md', 'Projects/Beta.md']);
});

test('line:() requires terms on the same line; section:()', () => {
  assert.deepEqual(paths('line:(brown fox)'), ['Projects/Alpha.md']);
  assert.deepEqual(paths('line:(fox bear)'), []);
  assert.deepEqual(paths('section:(Details fox)'), ['Projects/Beta.md']);
  assert.deepEqual(paths('section:(bear fox)'), []);
  assert.deepEqual(paths('section:(slow mentioned)'), []);
});

test('regex, match-case, ignore-case', () => {
  assert.deepEqual(paths('/qu.ck b[a-z]+n/'), ['Projects/Alpha.md']);
  assert.deepEqual(paths('/^# (Alpha|Beta)$/'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('match-case:FOX'), ['Daily/2026-01-01.md']);
  assert.deepEqual(paths('match-case:fox'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('ignore-case:FOX'), ['Daily/2026-01-01.md', 'Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('match-case:(Fox OR bear)'), ['Daily/2026-01-01.md', 'Projects/Beta.md']);
  assert.throws(() => searchDocs('/(unclosed/', docs), /Invalid regular expression/);
});

test('[property:value]', () => {
  assert.deepEqual(paths('[status:active]'), ['Projects/Alpha.md']);
  assert.deepEqual(paths('[status:active OR done]'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('[status]'), ['Projects/Alpha.md', 'Projects/Beta.md']);
  assert.deepEqual(paths('[status:done] fox'), ['Projects/Beta.md']);
  assert.deepEqual(paths('[tags:x]'), ['Projects/Alpha.md']);
});

test('results: file-name hits first, matches with line + offsets', () => {
  const r = searchDocs('alpha', docs);
  assert.equal(r[0].path, 'Projects/Alpha.md');
  const m = r[0].matches[0];
  assert.deepEqual([m.line, m.text.slice(m.start, m.end).toLowerCase()], [0, 'alpha']);
  const fox = searchDocs('fox', docs).find((x) => x.path === 'Daily/2026-01-01.md')!;
  assert.equal(fox.matches.length, 2);
  assert.equal(searchDocs('old', docs)[0].matches.length, 0); // name-only hit
  assert.equal(searchDocs('fox', docs, 2).length, 2);
});
