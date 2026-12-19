import type { ComponentType, SVGProps } from 'react';
import {
  FolderClosed, FilePlus, FolderPlus, ArrowDownUp, ChevronsDownUp, ChevronsUpDown, Search, Bookmark, Tag, Link, Info, GitFork, List,
  Settings, Command, FileText, Folder, File, Image, FileAudio, FileVideo, SquareKanban, Columns2, Rows2, X, Plus, ChevronRight, ChevronDown,
  ChevronLeft, ArrowLeft, ArrowRight, BookOpen, Pencil, EllipsisVertical, Ellipsis, Pin, PinOff, Copy, Trash2, FolderInput, Check, Sun, Moon,
  CalendarDays, ExternalLink, Menu, PanelLeft, PanelRight, PanelLeftClose, PanelRightClose, Wifi, WifiOff, RefreshCw, Cloud, CloudOff, LocateFixed,
  Undo2, Redo2, Bold, Italic, Highlighter, Heading, ListChecks, SquareCheck, IndentIncrease, IndentDecrease, Link2, ImagePlus, Paperclip, Upload,
  Download, Hash, Keyboard, Palette, Puzzle, Star, Clock, History, Code, Quote, Minus, Table, Layers, FileSearch, FilePlus2, SquarePen, Notebook,
  NotebookPen, StickyNote, BookmarkPlus, FolderOpen, ArrowUpRight, Maximize2, Minimize2, Wrench, Server, CircleAlert, TriangleAlert, CircleCheck,
  Globe, RotateCcw, Save, FileJson, Lock, Folders, FileCode, ListOrdered, Strikethrough, Sigma, SquareCode, MessageSquare, Brush, Type, WrapText,
  ListTree, Gem, Files, Terminal, ArrowUp, ArrowDown, FileType, Presentation, ChevronsLeft, ChevronsRight, SquareSplitHorizontal, SquareSplitVertical,
  Eye, Circle, Trash, Network, Home, Sparkles, Zap, Library, Archive, Unlink, Shuffle, MousePointer2, FileInput, Scissors, Crosshair, ListFilter, Navigation, Dices, TextCursorInput, Languages, Smartphone,
  ClipboardPaste, ZoomIn, CircleHelp, CornerDownRight, ListPlus, SquareDashed, Grid3x3, Map as MapIcon, ArrowLeftRight,
} from 'lucide-react';

type IconCmp = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number | string }>;

/** Obsidian (lucide) icon names -> components. Unknown names fall back to a file icon. */
const MAP: Record<string, IconCmp> = {
  'folder-closed': FolderClosed, 'file-plus': FilePlus, 'folder-plus': FolderPlus, 'arrow-up-narrow-wide': ArrowDownUp, 'arrow-down-up': ArrowDownUp,
  'chevrons-down-up': ChevronsDownUp, 'chevrons-up-down': ChevronsUpDown, search: Search, bookmark: Bookmark, tag: Tag, link: Link, info: Info,
  'git-fork': GitFork, 'lucide-git-fork': GitFork, graph: GitFork, list: List, settings: Settings, command: Command, 'file-text': FileText, folder: Folder, file: File,
  image: Image, 'file-audio': FileAudio, 'file-video': FileVideo, 'square-kanban': SquareKanban, kanban: SquareKanban, 'columns-2': Columns2, 'rows-2': Rows2,
  x: X, plus: Plus, 'chevron-right': ChevronRight, 'chevron-down': ChevronDown, 'chevron-left': ChevronLeft, 'arrow-left': ArrowLeft, 'arrow-right': ArrowRight,
  'book-open': BookOpen, pencil: Pencil, 'more-vertical': EllipsisVertical, 'more-horizontal': Ellipsis, pin: Pin, 'pin-off': PinOff, copy: Copy,
  'trash-2': Trash2, trash: Trash, 'folder-input': FolderInput, check: Check, sun: Sun, moon: Moon, 'calendar-days': CalendarDays, 'external-link': ExternalLink,
  menu: Menu, 'panel-left': PanelLeft, 'panel-right': PanelRight, 'panel-left-close': PanelLeftClose, 'panel-right-close': PanelRightClose, wifi: Wifi,
  'wifi-off': WifiOff, 'refresh-cw': RefreshCw, cloud: Cloud, 'cloud-off': CloudOff, 'locate-fixed': LocateFixed, 'undo-2': Undo2, 'redo-2': Redo2,
  bold: Bold, italic: Italic, highlighter: Highlighter, heading: Heading, 'list-checks': ListChecks, 'square-check': SquareCheck,
  'indent-increase': IndentIncrease, 'indent-decrease': IndentDecrease, 'link-2': Link2, 'image-plus': ImagePlus, paperclip: Paperclip, upload: Upload,
  download: Download, hash: Hash, keyboard: Keyboard, palette: Palette, puzzle: Puzzle, star: Star, clock: Clock, history: History, code: Code, quote: Quote,
  minus: Minus, table: Table, layers: Layers, 'file-search': FileSearch, 'file-plus-2': FilePlus2, 'square-pen': SquarePen, notebook: Notebook,
  'notebook-pen': NotebookPen, 'sticky-note': StickyNote, 'bookmark-plus': BookmarkPlus, 'folder-open': FolderOpen, 'arrow-up-right': ArrowUpRight,
  'maximize-2': Maximize2, 'minimize-2': Minimize2, wrench: Wrench, server: Server, 'circle-alert': CircleAlert, 'triangle-alert': TriangleAlert,
  'circle-check': CircleCheck, globe: Globe, 'rotate-ccw': RotateCcw, save: Save, 'file-json': FileJson, lock: Lock, folders: Folders, 'file-code': FileCode,
  'list-ordered': ListOrdered, strikethrough: Strikethrough, sigma: Sigma, 'square-code': SquareCode, 'message-square': MessageSquare, brush: Brush, type: Type,
  'wrap-text': WrapText, 'list-tree': ListTree, gem: Gem, files: Files, terminal: Terminal, 'arrow-up': ArrowUp, 'arrow-down': ArrowDown, 'file-type': FileType,
  presentation: Presentation, 'chevrons-left': ChevronsLeft, 'chevrons-right': ChevronsRight, 'separator-vertical': SquareSplitHorizontal,
  'separator-horizontal': SquareSplitVertical, eye: Eye, circle: Circle, network: Network, home: Home, sparkles: Sparkles, zap: Zap, library: Library,
  archive: Archive, unlink: Unlink, shuffle: Shuffle, 'mouse-pointer-2': MousePointer2, 'file-input': FileInput, scissors: Scissors, crosshair: Crosshair,
  navigation: Navigation, dices: Dices, 'text-cursor-input': TextCursorInput, languages: Languages, smartphone: Smartphone, 'links-coming-in': Link2, 'links-going-out': ExternalLink, 'list-filter': ListFilter, 'clipboard-paste': ClipboardPaste, 'zoom-in': ZoomIn, 'circle-help': CircleHelp, 'corner-down-right': CornerDownRight, 'list-plus': ListPlus, 'square-dashed': SquareDashed, 'grid-3x3': Grid3x3, map: MapIcon, 'arrow-left-right': ArrowLeftRight, 'pdf': FileType,
};

export function hasIcon(name: string): boolean { return name in MAP; }

export function Icon({ name, size, className, strokeWidth }: { name: string; size?: number; className?: string; strokeWidth?: number }) {
  const C = MAP[name] ?? File;
  return <C className={'svg-icon lucide-' + name + (className ? ' ' + className : '')} width={size ?? 18} height={size ?? 18} strokeWidth={strokeWidth ?? 1.75} aria-hidden="true" />;
}

/** Icon inside the standard `.clickable-icon` button. */
export function IconButton(p: { icon: string; label?: string; onClick?: (e: React.MouseEvent<HTMLElement>) => void; className?: string; active?: boolean; disabled?: boolean; size?: number; onContextMenu?: (e: React.MouseEvent<HTMLElement>) => void }) {
  return (
    <div role="button" tabIndex={0} aria-label={p.label} title={p.label}
      className={'clickable-icon' + (p.className ? ' ' + p.className : '') + (p.active ? ' is-active' : '') + (p.disabled ? ' is-disabled' : '')}
      onClick={(e) => { if (!p.disabled) p.onClick?.(e); }}
      onContextMenu={p.onContextMenu}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !p.disabled) { e.preventDefault(); p.onClick?.(e as unknown as React.MouseEvent<HTMLElement>); } }}>
      <Icon name={p.icon} size={p.size} />
    </div>
  );
}
