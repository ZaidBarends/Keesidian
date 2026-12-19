// Lets global commands (palette / hotkeys) act on the canvas shown in the active tab.
import { workspace } from '../layout/workspace';

export interface CanvasController {
  addChild(): void;
  addSibling(): void;
  addText(): void;
  addNote(): void;
  addLink(): void;
  addGroup(): void;
  autoLayout(): void;
  zoomToFit(): void;
  zoomToSelection(): void;
  toggleSnap(): void;
  toggleCollapse(): void;
  toggleMinimap(): void;
  selectAll(): void;
  undo(): void;
  redo(): void;
  focus(): void;
}

const controllers = new Map<string, CanvasController>();
export const canvasRegistry = {
  set(path: string, c: CanvasController | null) { if (c) controllers.set(path, c); else controllers.delete(path); },
  /** controller of the canvas in the active tab, if any */
  active(): CanvasController | null {
    const p = workspace.activeFilePath();
    return p && p.toLowerCase().endsWith('.canvas') ? controllers.get(p) ?? null : null;
  },
};
