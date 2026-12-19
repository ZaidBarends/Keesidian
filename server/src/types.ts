// Wire types mirroring web/src/contract.ts. Keep in sync.
export interface Entry { path: string; type: 'file' | 'folder'; size: number; mtime: number }
export interface LinkRef {
  raw: string;
  target: string;
  subpath?: string;
  display?: string;
  resolved: string | null;
  embed: boolean;
  line: number;
  col: number;
  kind: 'wiki' | 'md';
}
export interface HeadingRef { level: number; heading: string; line: number }
export interface NoteMeta {
  path: string; mtime: number; size: number;
  links: LinkRef[];
  tags: { tag: string; line: number }[];
  headings: HeadingRef[];
  blocks: { id: string; line: number }[];
  frontmatter: Record<string, unknown> | null;
  aliases: string[];
  tasks: { line: number; done: boolean; text: string }[];
  words: number;
}
export interface IndexResponse { rev: number; notes: Record<string, NoteMeta> }
export interface SearchMatch { line: number; text: string; start: number; end: number }
export interface SearchResult { path: string; score: number; matches: SearchMatch[] }
export type ChangeOp = 'create' | 'modify' | 'delete' | 'rename' | 'mkdir' | 'rmdir';
export interface Change { rev: number; op: ChangeOp; path: string; from?: string; hash?: string; mtime?: number; origin?: string }
export interface FileData { path: string; content: string; hash: string; mtime: number; size: number }
export interface PutResult { path: string; hash: string; mtime: number; size: number; merged: boolean; content?: string }
export interface ThemeInfo {
  name: string; dir: string;
  manifest: { name: string; version?: string; minAppVersion?: string; author?: string; authorUrl?: string };
  hasCss: boolean;
}
export interface CommunityTheme { name: string; author: string; repo: string; screenshot: string; modes: ('dark' | 'light')[] }

export type WsServerMessage =
  | { type: 'hello'; serverId: string; rev: number }
  | { type: 'pong' }
  | { type: 'change'; rev: number; op: ChangeOp; path: string; from?: string; hash?: string; mtime?: number; origin?: string }
  | { type: 'config'; name: string; rev: number }
  | { type: 'themes' };
