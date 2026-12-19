// Pure board mutations (operate in place on a cloned Board).
import { newCard, newLane, newId, extractMeta, type Board, type Card, type Lane } from './format';

export function findLane(b: Board, id: string): Lane | undefined { return b.lanes.find(l => l.id === id); }
export function findCard(b: Board, id: string): { lane: Lane; card: Card; index: number } | undefined {
  for (const lane of b.lanes) { const index = lane.cards.findIndex(c => c.id === id); if (index >= 0) return { lane, card: lane.cards[index], index }; }
  return undefined;
}

/** Apply lane "complete" semantics to a card that arrives in / leaves a lane. */
function applyLaneState(card: Card, from: Lane | null, to: Lane) {
  if (to.complete && !from?.complete) card.mark = 'x';
  else if (!to.complete && from?.complete && card.mark !== null && card.mark.toLowerCase() === 'x') card.mark = ' ';
}

/** `index` is the insertion index in the target lane after the card has been removed from its source. */
export function moveCard(b: Board, cardId: string, toLaneId: string, index: number): boolean {
  const src = findCard(b, cardId);
  const to = findLane(b, toLaneId);
  if (!src || !to) return false;
  src.lane.cards.splice(src.index, 1);
  const at = Math.max(0, Math.min(index, to.cards.length));
  if (src.lane !== to || at !== src.index) applyLaneState(src.card, src.lane, to);
  to.cards.splice(at, 0, src.card);
  return true;
}

export function moveLane(b: Board, laneId: string, index: number): boolean {
  const from = b.lanes.findIndex(l => l.id === laneId);
  if (from < 0) return false;
  const [lane] = b.lanes.splice(from, 1);
  b.lanes.splice(Math.max(0, Math.min(index, b.lanes.length)), 0, lane);
  return true;
}

export function addCard(b: Board, laneId: string, text: string, position: 'end' | 'start' | number = 'end', mark: string | null = ' '): Card | null {
  const lane = findLane(b, laneId);
  if (!lane) return null;
  const c = newCard(text, mark);
  if (lane.complete && c.mark !== null) c.mark = 'x';
  if (position === 'end') lane.cards.push(c); else if (position === 'start') lane.cards.unshift(c); else lane.cards.splice(position, 0, c);
  return c;
}

export function deleteCard(b: Board, cardId: string): boolean {
  const f = findCard(b, cardId);
  if (!f) return false;
  f.lane.cards.splice(f.index, 1);
  return true;
}

export function ensureArchive(b: Board): Lane {
  if (!b.archive) b.archive = newLane('Archive');
  return b.archive;
}
export function archiveCard(b: Board, cardId: string): boolean {
  const f = findCard(b, cardId);
  if (!f) return false;
  f.lane.cards.splice(f.index, 1);
  ensureArchive(b).cards.push(f.card);
  return true;
}
export function archiveLaneCards(b: Board, laneId: string, onlyComplete = false): number {
  const lane = findLane(b, laneId);
  if (!lane) return 0;
  const keep: Card[] = []; const out: Card[] = [];
  for (const c of lane.cards) (!onlyComplete || (c.mark !== null && c.mark.toLowerCase() === 'x') ? out : keep).push(c);
  if (out.length) { lane.cards = keep; ensureArchive(b).cards.push(...out); }
  return out.length;
}
export function restoreCard(b: Board, cardId: string, laneId?: string): boolean {
  if (!b.archive) return false;
  const i = b.archive.cards.findIndex(c => c.id === cardId);
  const to = (laneId && findLane(b, laneId)) || b.lanes[0];
  if (i < 0 || !to) return false;
  const [c] = b.archive.cards.splice(i, 1);
  if (to.complete && c.mark !== null) c.mark = 'x';
  to.cards.push(c);
  return true;
}

export function duplicateCard(b: Board, cardId: string): Card | null {
  const f = findCard(b, cardId);
  if (!f) return null;
  const c: Card = { ...f.card, id: newId('c') };
  f.lane.cards.splice(f.index + 1, 0, c);
  return c;
}

export function toggleComplete(b: Board, cardId: string): void {
  const f = findCard(b, cardId);
  if (!f) return;
  f.card.mark = f.card.mark !== null && f.card.mark.toLowerCase() === 'x' ? ' ' : 'x';
}

export function addLane(b: Board, title: string, index = b.lanes.length): Lane {
  const l = newLane(title);
  b.lanes.splice(Math.max(0, Math.min(index, b.lanes.length)), 0, l);
  return l;
}
export function deleteLane(b: Board, laneId: string): void { b.lanes = b.lanes.filter(l => l.id !== laneId); }

/** Toggle the lane `**Complete**` marker; turning it on checks all cards in the lane. */
export function setLaneComplete(b: Board, laneId: string, on: boolean): void {
  const lane = findLane(b, laneId);
  if (!lane) return;
  lane.complete = on;
  if (on) for (const c of lane.cards) if (c.mark !== null) c.mark = 'x';
}

export function sortLane(b: Board, laneId: string, by: 'text' | 'date'): void {
  const lane = findLane(b, laneId);
  if (!lane) return;
  const key = (c: Card) => by === 'date' ? (extractMeta(c.text).date?.iso ?? '\uffff') : extractMeta(c.text).display.toLowerCase();
  lane.cards.sort((a, c) => key(a).localeCompare(key(c)));
}

/** toggle sub-task checkbox on line `line` (0-based) of a card's text */
export function toggleTaskLine(text: string, line: number): string {
  const lines = text.split('\n');
  lines[line] = lines[line].replace(/\[( |x|X)\]/, (_m, c: string) => (c === ' ' ? '[x]' : '[ ]'));
  return lines.join('\n');
}
