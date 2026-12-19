import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNote, scanLinks } from '../src/parser.js';
import { LinkResolver } from '../src/links.js';

const note = (c: string) => parseNote('x.md', c, 1, c.length);

test('parses wikilinks, embeds, aliases, headings and blocks subpaths', () => {
  const m = note('Intro [[Note]] and [[Note|alias]] and [[Note#Head|x]] and [[Note#^blk]] and [[#Local]] and ![[img.png|300]] and [[folder/Deep Note]]\n');
  const l = m.links;
  assert.equal(l.length, 7);
  assert.deepEqual([l[0].target, l[0].subpath, l[0].display, l[0].embed], ['Note', undefined, undefined, false]);
  assert.deepEqual([l[1].target, l[1].display], ['Note', 'alias']);
  assert.deepEqual([l[2].target, l[2].subpath, l[2].display], ['Note', '#Head', 'x']);
  assert.equal(l[3].subpath, '#^blk');
  assert.deepEqual([l[4].target, l[4].subpath], ['', '#Local']);
  assert.deepEqual([l[5].target, l[5].embed, l[5].display, l[5].raw], ['img.png', true, '300', 'img.png|300']);
  assert.equal(l[6].target, 'folder/Deep Note');
  assert.equal(l[0].kind, 'wiki');
  assert.equal(l[0].line, 0);
});

test('parses markdown links incl. angle brackets, encoding, skipping URLs', () => {
  const m = note('[a](Note.md) [b](<My Note.md#Head>) [c](My%20Note.md) [d](https://x.y/z) ![e|200](pic.png) [f](mailto:a@b.c)\n');
  assert.deepEqual(m.links.map((l) => [l.target, l.kind, l.embed]), [
    ['Note.md', 'md', false], ['My Note.md', 'md', false], ['My Note.md', 'md', false], ['pic.png', 'md', true],
  ]);
  assert.equal(m.links[1].subpath, '#Head');
  assert.equal(m.links[3].display, 'e|200');
});

test('ignores links and tags in code, math and comments', () => {
  const md = '```\n[[InFence]] #fencetag\n```\n`[[Inline]] #inl` %%[[Comment]] #ctag%% [[Real]] #real\n$$\n[[Math]]\n$$\n';
  const m = note(md);
  assert.deepEqual(m.links.map((l) => l.target), ['Real']);
  assert.deepEqual(m.tags.map((t) => t.tag), ['#real']);
});

test('tags: nested, numeric, frontmatter, not in urls/links', () => {
  const m = note('---\ntags: [alpha, "#beta/sub"]\n---\nText #a/b and #2024 and https://x.com/#frag and [[Note#Head]] #ok_1-x\n# Heading not tag\n');
  const tags = m.tags.map((t) => t.tag).sort();
  assert.deepEqual(tags, ['#a/b', '#alpha', '#beta/sub', '#ok_1-x']);
  assert.equal(m.tags.find((t) => t.tag === '#alpha')!.line, 1);
});

test('frontmatter, aliases, headings, blocks, tasks, words', () => {
  const md = '---\ntitle: T\naliases:\n  - One\n  - Two\ncount: 3\n---\n# H1\nPara one ^blk1\n## H2 ##\n- [ ] todo item\n- [x] done item\n1. [X] numbered\nthree words here\n';
  const m = note(md);
  assert.deepEqual(m.frontmatter, { title: 'T', aliases: ['One', 'Two'], count: 3 });
  assert.deepEqual(m.aliases, ['One', 'Two']);
  assert.deepEqual(m.headings, [{ level: 1, heading: 'H1', line: 7 }, { level: 2, heading: 'H2', line: 9 }]);
  assert.deepEqual(m.blocks, [{ id: 'blk1', line: 8 }]);
  assert.deepEqual(m.tasks.map((t) => [t.done, t.text]), [[false, 'todo item'], [true, 'done item'], [true, 'numbered']]);
  assert.ok(m.words >= 10);
});

test('alias as comma string and invalid yaml', () => {
  assert.deepEqual(note('---\nalias: a, b\n---\n').aliases, ['a', 'b']);
  assert.equal(note('---\nfoo: [unclosed\n---\ntext').frontmatter, null);
  assert.equal(note('no frontmatter').frontmatter, null);
  assert.deepEqual(note('---\n---\nx').frontmatter, {});
});

test('scanLinks offsets allow exact replacement', () => {
  const c = 'a [[Foo|bar]] b ![](pic one.png) c [x](<My Doc.md>)';
  const links = scanLinks(c);
  assert.equal(c.slice(links[0].start, links[0].end), '[[Foo|bar]]');
  assert.equal(c.slice(links[1].targetStart, links[1].targetEnd), 'My Doc.md');
});

test('kanban board file parses (frontmatter + settings footer)', () => {
  const md = '---\n\nkanban-plugin: board\n\n---\n\n## Todo\n\n- [ ] Card [[Link]] #t @{2026-01-01}\n\n%% kanban:settings\n```\n{"kanban-plugin":"board"}\n```\n%%\n';
  const m = note(md);
  assert.deepEqual(m.frontmatter, { 'kanban-plugin': 'board' });
  assert.deepEqual(m.links.map((l) => l.target), ['Link']);
  assert.deepEqual(m.tags.map((t) => t.tag), ['#t']);
});

test('LinkResolver: shortest path, case-insensitive, folder preference, extensions, relative', () => {
  const r = new LinkResolver(['Note.md', 'a/Note.md', 'a/b/Deep.md', 'img/pic.png', 'docs/file.pdf', 'Other/readme.md', 'a/readme.md', 'x/Sub Page.md']);
  assert.equal(r.resolve('note', 'z.md'), 'Note.md');
  assert.equal(r.resolve('Note', 'a/q.md'), 'Note.md'); // exact root path wins
  assert.equal(r.resolve('a/Note', 'z.md'), 'a/Note.md');
  assert.equal(r.resolve('b/Deep', 'z.md'), 'a/b/Deep.md');
  assert.equal(r.resolve('Deep.md', 'z.md'), 'a/b/Deep.md');
  assert.equal(r.resolve('pic.png', 'z.md'), 'img/pic.png');
  assert.equal(r.resolve('file.pdf', 'z.md'), 'docs/file.pdf');
  assert.equal(r.resolve('readme', 'z.md'), 'a/readme.md'); // fewer segments tie -> alphabetical
  assert.equal(r.resolve('readme', 'Other/n.md'), 'Other/readme.md');
  assert.equal(r.resolve('missing', 'z.md'), null);
  assert.equal(r.resolve('', 'z.md'), 'z.md');
  assert.equal(r.resolve('./Sub Page', 'x/y.md'), 'x/Sub Page.md');
  assert.equal(r.resolve('../Note', 'a/y.md'), 'Note.md');
  assert.equal(r.resolve('../../Note', 'a/y.md'), null);
  assert.equal(r.shortestLink('a/b/Deep.md', 'z.md'), 'Deep');
  assert.equal(r.shortestLink('a/Note.md', 'z.md'), 'a/Note');
  assert.equal(r.shortestLink('img/pic.png', 'z.md'), 'pic.png');
});
