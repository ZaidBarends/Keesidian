import { useRef } from 'react';
import { Icon } from '../lib/icons';
import { bounds, type CNode } from './format';

export interface Vp { x: number; y: number; z: number; }

export const PRESET_LABELS = ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Purple'];

export function ColorPicker({ value, onPick }: { value?: string; onPick(c: string | undefined): void }) {
  const hex = value && /^#/.test(value) ? value : '#8888ff';
  return (
    <div className="canvas-color-picker" onPointerDown={(e) => e.stopPropagation()}>
      <div className={'canvas-color-swatch is-none' + (!value ? ' is-active' : '')} aria-label="No color" title="No color" onClick={() => onPick(undefined)}><Icon name="x" size={12} /></div>
      {PRESET_LABELS.map((l, i) => (
        <div key={i} className={'canvas-color-swatch' + (value === String(i + 1) ? ' is-active' : '')} data-color={String(i + 1)} aria-label={l} title={l} onClick={() => onPick(String(i + 1))} />
      ))}
      <label className="canvas-color-swatch is-custom" title="Custom color">
        <Icon name="palette" size={12} />
        <input type="color" value={hex} onChange={(e) => onPick(e.target.value)} />
      </label>
    </div>
  );
}

export function Minimap({ nodes, vp, size, onJump }: { nodes: CNode[]; vp: Vp; size: { w: number; h: number }; onJump(wx: number, wy: number): void }) {
  const W = 180, H = 120;
  const view = { x: -vp.x / vp.z, y: -vp.y / vp.z, width: size.w / vp.z, height: size.h / vp.z };
  const b = bounds([...nodes.filter((n) => n.type !== 'group' || true), view]) ?? view;
  const pad = Math.max(b.width, b.height) * 0.05;
  const bx = b.x - pad, by = b.y - pad, bw = b.width + pad * 2, bh = b.height + pad * 2;
  const scale = Math.min(W / bw, H / bh);
  const ox = (W - bw * scale) / 2, oy = (H - bh * scale) / 2;
  const drag = useRef(false);
  const jump = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onJump(bx + (e.clientX - r.left - ox) / scale, by + (e.clientY - r.top - oy) / scale);
  };
  return (
    <div className="canvas-minimap" onPointerDown={(e) => e.stopPropagation()}>
      <svg width={W} height={H} onPointerDown={(e) => { drag.current = true; e.currentTarget.setPointerCapture(e.pointerId); jump(e); }}
        onPointerMove={(e) => { if (drag.current) jump(e); }} onPointerUp={() => { drag.current = false; }}>
        {nodes.map((n) => (
          <rect key={n.id} className={'canvas-minimap-node' + (n.type === 'group' ? ' is-group' : '')} data-color={/^[1-6]$/.test(n.color ?? '') ? n.color : undefined}
            x={ox + (n.x - bx) * scale} y={oy + (n.y - by) * scale} width={Math.max(1.5, n.width * scale)} height={Math.max(1.5, n.height * scale)} />
        ))}
        <rect className="canvas-minimap-viewport" x={ox + (view.x - bx) * scale} y={oy + (view.y - by) * scale} width={view.width * scale} height={view.height * scale} />
      </svg>
    </div>
  );
}

export function HelpBody() {
  const rows: [string, string][] = [
    ['Double-click / double-tap empty space', 'New text card'],
    ['Double-click card / Enter on root', 'Edit text (Esc to finish)'],
    ['Tab', 'Add child (connected on the right)'],
    ['Enter', 'Add sibling below (on the root: edit it)'],
    ['Ctrl+Enter (while editing)', 'Finish and add sibling'],
    ['Shift+Tab / Backspace on empty', 'Select parent'],
    ['Arrow keys', 'Move between connected cards'],
    ['Shift+Arrow', 'Nudge selection'],
    ['Drag from a side dot', 'Connect to a card or create a new one'],
    ['Space + drag / middle-drag', 'Pan'],
    ['Wheel / pinch', 'Zoom (trackpad two-finger scroll pans)'],
    ['Shift+click / drag on empty', 'Multi-select'],
    ['Ctrl+C / X / V / D', 'Copy, cut, paste, duplicate'],
    ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
    ['Delete', 'Delete selection'],
    ['Ctrl+A', 'Select all'],
    ['Long-press (touch)', 'Context menu'],
  ];
  return (
    <div className="canvas-help">
      <table><tbody>{rows.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody></table>
    </div>
  );
}
