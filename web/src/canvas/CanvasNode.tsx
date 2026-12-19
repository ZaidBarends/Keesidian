import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { vault, useVault } from '../store/vault';
import { Icon } from '../lib/icons';
import { basename, extname, stem, IMAGE_EXT, AUDIO_EXT, VIDEO_EXT } from '../lib/path';
import ReadingView from '../editor/ReadingView';
import PdfEmbed from '../editor/pdf/PdfEmbed';
import { hexToRgb, isPresetColor, type CNode, type Side } from './format';

export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
export const RESIZE_DIRS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;

export function colorProps(color: string | undefined): { 'data-color'?: string; style?: CSSProperties } {
  if (!color) return {};
  if (isPresetColor(color)) return { 'data-color': color };
  const rgb = hexToRgb(color);
  if (!rgb) return {};
  return { 'data-color': 'custom', style: { ['--canvas-color' as string]: rgb.join(', ') } };
}

export interface NodeProps {
  node: CNode;
  canvasPath: string;
  selected: boolean;
  /** exactly one node selected -> show resize handles */
  single: boolean;
  editing: boolean;
  /** 0 = leaf */
  childCount: number;
  connectTarget: boolean;
  /** zoomed far out: skip expensive content rendering */
  lod: boolean;
  onText(id: string, text: string): void;
  onGrow(id: string, h: number): void;
  onFinish(id: string, how: 'blur' | 'escape' | 'child' | 'sibling' | 'parent' | 'backspace'): void;
  onLabel(id: string, label: string): void;
}

function CanvasNodeImpl(p: NodeProps) {
  const { node: n, selected, single, editing } = p;
  const cp = colorProps(n.color);
  const cls = ['canvas-node', 'canvas-node-type-' + n.type];
  if (n.color) cls.push('is-themed');
  if (selected) cls.push('is-focused', 'is-selected');
  if (editing) cls.push('is-editing');
  if (p.connectTarget) cls.push('is-connect-target');
  if (n.collapsed) cls.push('is-collapsed');
  const style: CSSProperties = { transform: `translate(${n.x}px, ${n.y}px)`, width: n.width, height: n.height, ...cp.style };
  return (
    <div className={cls.join(' ')} data-node-id={n.id} data-color={cp['data-color']} style={style}>
      {n.type === 'group' ? <GroupBody {...p} /> : (
        <>
          <div className="canvas-node-container">
            <div className="canvas-node-content">
              {n.type === 'text' && <TextBody {...p} />}
              {n.type === 'file' && !p.lod && <FileBody node={n} canvasPath={p.canvasPath} />}
              {n.type === 'link' && <LinkBody node={n} />}
            </div>
          </div>
          {n.type === 'file' && <div className="canvas-node-label">{n.file ? stem(n.file) + (extname(n.file) === 'md' ? '' : '.' + extname(n.file)) + (n.subpath ?? '') : ''}</div>}
        </>
      )}
      {!editing && (single || !selected) && SIDES.map((s) => <div key={s} className={'canvas-node-connection-point is-' + s} data-handle={s} data-node-id={n.id} />)}
      {selected && single && !editing && RESIZE_DIRS.map((d) => <div key={d} className={'canvas-node-resizer is-' + d} data-resize={d} />)}
      {p.childCount > 0 && !editing && (
        <div className={'canvas-node-collapse' + (n.collapsed ? ' is-collapsed' : '')} data-collapse={n.id} aria-label={n.collapsed ? 'Expand branch' : 'Collapse branch'}>
          {n.collapsed ? <span>{p.childCount}</span> : <Icon name="chevron-left" size={12} strokeWidth={2.5} />}
        </div>
      )}
    </div>
  );
}
export const CanvasNode = memo(CanvasNodeImpl, (a, b) =>
  a.node === b.node && a.selected === b.selected && a.single === b.single && a.editing === b.editing && a.childCount === b.childCount
  && a.connectTarget === b.connectTarget && a.lod === b.lod && a.canvasPath === b.canvasPath);

/* ------------------------------ text ------------------------------ */
function TextBody(p: NodeProps) {
  const { node: n, editing } = p;
  const ta = useRef<HTMLTextAreaElement>(null);
  const initial = useRef(n.text ?? '');
  useEffect(() => {
    if (!editing) return;
    initial.current = n.text ?? '';
    const t = ta.current; if (!t) return;
    t.focus({ preventScroll: true });
    t.setSelectionRange(t.value.length, t.value.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  // grow node height so text never overflows while typing
  useLayoutEffect(() => {
    const t = ta.current; if (!editing || !t) return;
    if (t.scrollHeight > t.clientHeight + 1) p.onGrow(n.id, n.height + (t.scrollHeight - t.clientHeight));
  });
  if (editing) {
    return (
      <textarea ref={ta} className="canvas-node-textarea" value={n.text ?? ''} spellCheck data-canvas-editor="1" placeholder="Type..."
        onChange={(e) => p.onText(n.id, e.target.value)}
        onBlur={() => p.onFinish(n.id, 'blur')}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const v = e.currentTarget.value;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); p.onFinish(n.id, 'escape'); }
          else if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); p.onFinish(n.id, 'child'); }
          else if (e.key === 'Tab' && e.shiftKey) { e.preventDefault(); e.stopPropagation(); p.onFinish(n.id, 'parent'); }
          else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); p.onFinish(n.id, 'sibling'); }
          else if (e.key === 'Backspace' && v === '') { e.preventDefault(); e.stopPropagation(); p.onFinish(n.id, 'backspace'); }
          else e.stopPropagation();
        }} />
    );
  }
  const text = n.text ?? '';
  if (p.lod) return <div className="canvas-node-lod-text">{text.slice(0, 200)}</div>;
  if (!text.trim()) return <div className="canvas-node-placeholder">Double-click to edit</div>;
  return <ReadingView path={p.canvasPath} content={text} className="canvas-node-markdown" />;
}

/* ------------------------------ file ------------------------------ */
function FileBody({ node, canvasPath }: { node: CNode; canvasPath: string }) {
  const file = node.file ?? '';
  const exists = useVault(() => (file ? vault.exists(file) : false));
  const ready = useVault(() => vault.ready);
  const ext = extname(file);
  if (!file) return <div className="canvas-node-placeholder">No file</div>;
  if (ready && !exists) return <div className="canvas-node-placeholder canvas-node-missing"><Icon name="triangle-alert" size={16} /> {basename(file)} not found</div>;
  if (!ext || ext === 'md') return <ReadingView path={file} subpath={node.subpath} className="canvas-node-markdown" />;
  if (IMAGE_EXT.includes(ext)) return <img className="canvas-node-media" src={vault.rawUrl(file)} alt={basename(file)} draggable={false} loading="lazy" />;
  if (ext === 'pdf') return <div className="canvas-node-pdf"><PdfEmbed path={file} height={Math.max(120, node.height - 24)} /></div>;
  if (AUDIO_EXT.includes(ext)) return <div className="canvas-node-filecard"><Icon name="file-audio" size={28} /><audio controls src={vault.rawUrl(file)} /></div>;
  if (VIDEO_EXT.includes(ext)) return <video className="canvas-node-media" controls playsInline src={vault.rawUrl(file)} />;
  void canvasPath;
  return <div className="canvas-node-filecard"><Icon name={ext === 'canvas' ? 'git-fork' : 'file'} size={28} /><div className="canvas-node-filename">{basename(file)}</div></div>;
}

/* ------------------------------ link ------------------------------ */
export function hostOf(url: string): string { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } }
function LinkBody({ node }: { node: CNode }) {
  const url = node.url ?? '';
  return (
    <div className="canvas-node-linkcard" title={url}>
      <Icon name="globe" size={22} />
      <div className="canvas-node-link-text">
        <div className="canvas-node-link-host">{hostOf(url) || 'Link'}</div>
        <div className="canvas-node-link-url">{url}</div>
      </div>
      <div className="canvas-node-link-open clickable-icon" data-open-url={node.id} aria-label="Open link"><Icon name="external-link" size={16} /></div>
    </div>
  );
}

/* ------------------------------ group ------------------------------ */
function GroupBody(p: NodeProps) {
  const n = p.node;
  const editing = p.editing;
  const [val, setVal] = useState(n.label ?? '');
  useEffect(() => { setVal(n.label ?? ''); }, [n.label, editing]);
  const done = (how: 'blur' | 'escape') => { if (val !== (n.label ?? '')) p.onLabel(n.id, val); p.onFinish(n.id, how); };
  return (
    <>
      <div className="canvas-node-container">
        <div className="canvas-group-hit is-top" /><div className="canvas-group-hit is-bottom" />
        <div className="canvas-group-hit is-left" /><div className="canvas-group-hit is-right" />
      </div>
      {editing ? (
        <input className="canvas-node-label canvas-group-label-input" autoFocus value={val} spellCheck={false} onChange={(e) => setVal(e.target.value)} onBlur={() => done('blur')}
          onPointerDown={(e) => e.stopPropagation()} data-canvas-editor="1"
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') { (e.target as HTMLInputElement).blur(); } }} />
      ) : (
        <div className="canvas-node-label">{n.label || 'Group'}</div>
      )}
    </>
  );
}
