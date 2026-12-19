import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import './theme.css';
import { seed, vault } from './mockVault';
import KanbanView from '../../kanban/KanbanView';
import BacklinksPanel from '../BacklinksPanel';
import OutgoingLinksPanel from '../OutgoingLinksPanel';
import OutlinePanel from '../OutlinePanel';
import TagsPanel from '../TagsPanel';
import SearchPanel from '../SearchPanel';
import BookmarksPanel from '../BookmarksPanel';
import PropertiesPanel from '../PropertiesPanel';
import GraphView from '../GraphView';
import { newBoardTemplate } from '../../kanban/format';

const board = `---\n\nkanban-plugin: board\n\n---\n\n## Todo\n\n- [ ] Write spec #docs @{2020-01-31}\n- [ ] Card with [[Alpha]] link and ==highlight== and **bold**\n- [ ] Third card\n  with body line\n  - [ ] sub task\n\n\n## Doing\n\n- [ ] In progress #wip\n\n\n## Done\n\n**Complete**\n\n- [x] Finished card\n\n\n***\n\n## Archive\n\n- [x] old card\n\n%% kanban:settings\n\`\`\`\n{"kanban-plugin":"board"}\n\`\`\`\n%%\n`;
seed('Board.md', board);
seed('New.md', newBoardTemplate());
seed('Alpha.md', '---\ntitle: Alpha\ndone: true\ncount: 3\n---\n# Alpha\n\nLinks to [[Beta]] and [[Missing note]]. #project/x\n\n## Sub heading\n\nMentions Gamma here.\n');
seed('Beta.md', '# Beta\n\nBack to [[Alpha]] and [[Gamma]]. #project/y #todo\n\n## Section\n');
seed('Gamma.md', '# Gamma\n\nAlpha is mentioned without a link. [[Beta]]\n');
seed('folder/Delta.md', '# Delta\n\nlonely note #todo\n');
for (let i = 0; i < 60; i++) seed(`gen/N${i}.md`, `# N${i}\n\n[[N${(i * 7 + 3) % 60}]] [[N${(i + 1) % 60}]] [[Alpha]]\n`);
vault.rebuild();

const views: Record<string, (p: { active: string }) => JSX.Element> = {
  kanban: () => <KanbanView path="Board.md" />,
  kanban2: () => <KanbanView path="New.md" />,
  graph: p => <GraphView activePath={p.active} />,
  local: p => <GraphView local activePath={p.active} />,
  search: p => <SearchPanel activePath={p.active} />,
  backlinks: p => <BacklinksPanel activePath={p.active} />,
  outgoing: p => <OutgoingLinksPanel activePath={p.active} />,
  outline: p => <OutlinePanel activePath={p.active} />,
  tags: p => <TagsPanel activePath={p.active} />,
  bookmarks: p => <BookmarksPanel activePath={p.active} />,
  props: p => <PropertiesPanel activePath={p.active} />,
};
function App() {
  const q = new URLSearchParams(location.search);
  const [view, setView] = useState(q.get('v') ?? 'kanban');
  const [active, setActive] = useState('Alpha.md');
  (window as unknown as { __active: string }).__active = active;
  const V = views[view];
  return (
    <div id="shell">
      <div id="tabs">
        {Object.keys(views).map(k => <button key={k} className={k === view ? 'mod-cta' : ''} onClick={() => setView(k)}>{k}</button>)}
        <select value={active} onChange={e => setActive(e.target.value)}>{['Alpha.md', 'Beta.md', 'Gamma.md', 'folder/Delta.md'].map(p => <option key={p}>{p}</option>)}</select>
      </div>
      <div id="stage"><div className="host"><V active={active} /></div></div>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
