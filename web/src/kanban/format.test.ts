// Run: ../../../server/node_modules/.bin/tsx src/kanban/format.test.ts   (from web/)  — no test framework needed.
import { parseBoard, serializeBoard, newBoardTemplate, isKanban, extractMeta, setCardDate, dateStatus, isChecked } from './format';

declare const process: { exit(code: number): never };
let failed = 0;
function eq(a: unknown, b: unknown, name: string) {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) { failed++; console.error('FAIL', name, '\n  got     ', JSON.stringify(a), '\n  expected', JSON.stringify(b)); } else console.log('ok  ', name);
}

const FOOT = '%% kanban:settings\n```\n{"kanban-plugin":"board","list-collapse":[false,true]}\n```\n%%\n';
const fixtures: Record<string, string> = {
  spec: `---\n\nkanban-plugin: board\n\n---\n\n## Todo\n\n- [ ] Write spec #tag @{2026-01-31}\n- [ ] Another card with [[Link]]\n\n## Doing\n\n- [ ] Card\n\n## Done\n\n- [x] Finished card\n\n${FOOT}`,
  plugin: `---\n\nkanban-plugin: board\n\n---\n\n## Backlog\n\n- [ ] one\n- [ ] two\n  second line\n  third line\n\n\n## Done\n\n**Complete**\n\n- [x] a\n- [x] b\n\n\n***\n\n## Archive\n\n- [x] old card\n\n${FOOT}`,
  empty: `---\n\nkanban-plugin: board\n\n---\n\n## A\n\n\n\n## B\n\n\n\n${FOOT}`,
  multiline: `---\n\nkanban-plugin: board\n\n---\n\n## L\n\n- [ ] title\n  body para\n\n  second para\n  - nested\n    - deep\n- [ ] next\n\n\n${FOOT}`,
  nocheckbox: `---\n\nkanban-plugin: board\n\n---\n\n## L\n\n- plain item\n* star item\n- [/] partial\n- [ ]\n\n\n${FOOT}`,
  crlf: `---\r\n\r\nkanban-plugin: board\r\n\r\n---\r\n\r\n## L\r\n\r\n- [ ] x\r\n\r\n\r\n${FOOT.replace(/\n/g, '\r\n')}`,
  tabs: `---\n\nkanban-plugin: board\n\n---\n\n## L\n\n- [ ] x\n\ty\n\n\n${FOOT}`,
  preamble: `---\n\nkanban-plugin: board\n\n---\n\nSome intro text\n\n## L\n\nnote paragraph\n\n- [ ] x\n\ntrailing text\n\n\n${FOOT}`,
  nofooter: `---\n\nkanban-plugin: board\n\n---\n\n## L\n\n- [ ] x\n`,
  template: newBoardTemplate(),
  template2: newBoardTemplate(['A', 'B']),
};
for (const [name, text] of Object.entries(fixtures)) {
  const b = parseBoard(text);
  const out = serializeBoard(b);
  eq(out, text, `roundtrip ${name}`);
  eq(serializeBoard(parseBoard(out)), out, `idempotent ${name}`);
  eq(isKanban(text), true, `isKanban ${name}`);
}
// sloppy input: not byte identical but stable after one pass and without data loss
const sloppy = `---\nkanban-plugin: board\n---\n## A\n- [ ] x\n- [x] y\n## B\n- [ ] z\n`;
const s1 = serializeBoard(parseBoard(sloppy));
eq(serializeBoard(parseBoard(s1)), s1, 'sloppy stable');
eq(parseBoard(s1).lanes.map(l => l.cards.map(c => c.text)), [['x', 'y'], ['z']], 'sloppy content kept');

const p = parseBoard(fixtures.plugin);
eq(p.lanes.map(l => l.title), ['Backlog', 'Done'], 'lane titles');
eq(p.lanes[1].complete, true, 'complete flag');
eq(p.lanes[0].cards[1].text, 'two\nsecond line\nthird line', 'multi-line card');
eq(p.archive?.cards.map(c => c.text), ['old card'], 'archive');
eq(isChecked(p.lanes[1].cards[0]), true, 'checked');
eq(parseBoard(fixtures.multiline).lanes[0].cards[0].text, 'title\nbody para\n\nsecond para\n- nested\n  - deep', 'blank + nested');
eq(parseBoard(fixtures.nocheckbox).lanes[0].cards.map(c => c.mark), [null, null, '/', ' '], 'marks');
eq(parseBoard(fixtures.preamble).preamble.join('|'), 'Some intro text|', 'preamble');
eq(parseBoard(fixtures.spec).footer, FOOT, 'footer verbatim');
eq(isKanban('# not a board'), false, 'isKanban negative');

// meta
const m = extractMeta('Fix bug #bug/ui #2 @{2026-02-03} @@{14:00} see [[Note#h]] `#notatag`');
eq(m.tags, ['#bug/ui'], 'tags');
eq(m.date?.iso, '2026-02-03', 'date');
eq(m.time, '14:00', 'time');
eq(m.display, 'Fix bug #bug/ui #2 see [[Note#h]] `#notatag`', 'display');
eq(setCardDate('A card @{2020-01-01}', '2026-05-05'), 'A card @{2026-05-05}', 'set date');
eq(setCardDate('A card @{2020-01-01}', null), 'A card', 'clear date');
eq(dateStatus('2000-01-01', false), 'past', 'overdue');
eq(dateStatus('2000-01-01', true), 'none', 'done not overdue');
eq(dateStatus('2999-01-01', false), 'future', 'future');
if (failed) { console.error(failed + ' failed'); process.exit(1); } else console.log('all kanban format tests passed');
