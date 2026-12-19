import { useEffect, useMemo, useState } from 'react';
import type { CommunityTheme } from '../contract';
import { themeManager, useThemeStore } from '../themes/themeManager';
import { ui } from '../store/ui';
import { workspace } from '../layout/workspace';
import { Icon } from '../lib/icons';

export function openCommunityThemes() {
  const id = ui.openModal(() => <CommunityThemes close={() => ui.closeModal(id)} />, { className: 'mod-community-theme', title: 'Community themes' });
}

function CommunityThemes({ close }: { close: () => void }) {
  const [list, setList] = useState<CommunityTheme[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<'all' | 'dark' | 'light'>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const installed = useThemeStore().themes;
  const [sel, setSel] = useState<CommunityTheme | null>(null);
  useEffect(() => { themeManager.communityList().then((l) => { setList(l); if (!l.length) setErr('The community theme list could not be loaded. The server needs internet access to github.com.'); }).catch((e: Error) => setErr(e.message)); }, []);
  const filtered = useMemo(() => (list ?? []).filter((t) => (mode === 'all' || t.modes?.includes(mode)) && (!q || (t.name + ' ' + t.author).toLowerCase().includes(q.toLowerCase()))), [list, q, mode]);
  const isInstalled = (t: CommunityTheme) => installed.some((i) => i.dir.toLowerCase() === t.name.toLowerCase() || i.manifest.name?.toLowerCase() === t.name.toLowerCase());
  const install = async (t: CommunityTheme) => {
    setBusy(t.repo);
    try { await themeManager.installCommunity(t.repo, true); workspace.notice(`Theme "${t.name}" installed and activated.`); }
    catch (e) { workspace.notice(`Could not install theme: ${(e as Error).message}`); }
    finally { setBusy(null); }
  };
  if (sel) {
    return (
      <div className="community-modal-details">
        <div className="community-modal-button-container"><button onClick={() => setSel(null)}>← Back</button></div>
        <div className="community-modal-info">
          <div className="community-modal-title">{sel.name}</div>
          <div className="community-modal-author">By {sel.author}</div>
          <div className="community-modal-controls">
            <button className="mod-cta" disabled={busy === sel.repo} onClick={() => void install(sel)}>{busy === sel.repo ? 'Installing…' : isInstalled(sel) ? 'Reinstall & use' : 'Install and use'}</button>
            <a href={'https://github.com/' + sel.repo} target="_blank" rel="noopener noreferrer"><button>View on GitHub</button></a>
          </div>
        </div>
        {sel.screenshot && <img className="community-modal-screenshot" loading="lazy" referrerPolicy="no-referrer" src={`https://raw.githubusercontent.com/${sel.repo}/HEAD/${sel.screenshot}`} alt={sel.name} />}
      </div>
    );
  }
  return (
    <div className="community-modal-search-and-list">
      <div className="community-modal-search">
        <input type="search" placeholder="Search community themes…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <select className="dropdown" value={mode} onChange={(e) => setMode(e.target.value as 'all' | 'dark' | 'light')}>
          <option value="all">All</option><option value="dark">Dark</option><option value="light">Light</option>
        </select>
      </div>
      {!list && !err && <div className="k-loading"><div className="k-spinner" /></div>}
      {err && <div className="setting-item-description" style={{ padding: 12 }}>{err}</div>}
      <div className="community-modal-grid">
        {filtered.slice(0, 120).map((t) => (
          <div key={t.repo} className="community-item" onClick={() => setSel(t)}>
            <div className="community-item-name">{t.name}{isInstalled(t) && <span className="flair mod-pop"><Icon name="check" size={12} /></span>}</div>
            <div className="community-item-author">By {t.author}</div>
            {t.screenshot && <img className="community-item-screenshot" loading="lazy" referrerPolicy="no-referrer" src={`https://raw.githubusercontent.com/${t.repo}/HEAD/${t.screenshot}`} alt="" />}
          </div>
        ))}
      </div>
      <div className="modal-button-container"><button onClick={close}>Close</button></div>
    </div>
  );
}
