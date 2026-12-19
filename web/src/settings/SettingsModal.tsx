import { useEffect, useMemo, useRef, useState } from 'react';
import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'react';
import { Icon } from '../lib/icons';
import { ui, uiStore } from '../store/ui';
import { vault, useVault, useConfig, useSyncStatus, DEFAULT_CORE_PLUGINS } from '../store/vault';
import { themeManager, useThemeStore, hslToHex } from '../themes/themeManager';
import { api, clientId, normalizeServerUrl, serverBase, setServerBase, testServer } from '../api/client';
import { workspace } from '../layout/workspace';
import { Button, Dropdown, Heading, Setting, Slider, TextField, Toggle, useAppSetting } from './controls';
import { openCommunityThemes } from './CommunityThemes';
import { commands, effectiveHotkeys, isCustomized, type Command } from '../commands/registry';
import { eventToHotkey, hotkeyLabel, sameHotkey, type Hotkey } from '../commands/hotkeys';
import { confirmDialog, promptText } from '../modals/Prompt';
import { useDevice } from '../lib/device';
import { fmtBytes } from '../lib/util';
import type { AppearanceConfig } from '../contract';

type Tab = 'editor' | 'files' | 'appearance' | 'hotkeys' | 'core-plugins' | 'sync' | 'about';
const TABS: { id: Tab; name: string; icon: string }[] = [
  { id: 'editor', name: 'Editor', icon: 'pencil' }, { id: 'files', name: 'Files and links', icon: 'files' }, { id: 'appearance', name: 'Appearance', icon: 'brush' },
  { id: 'hotkeys', name: 'Hotkeys', icon: 'keyboard' }, { id: 'core-plugins', name: 'Core plugins', icon: 'puzzle' }, { id: 'sync', name: 'Sync', icon: 'refresh-cw' }, { id: 'about', name: 'About', icon: 'info' },
];
const tabStore = createStore<{ tab: Tab; id: number | null }>(() => ({ tab: 'editor', id: null }));

export function openSettings(tab?: Tab) {
  const st = tabStore.getState();
  if (tab) tabStore.setState({ tab });
  if (st.id !== null && uiStore.getState().modals.some((m) => m.id === st.id)) return;
  const id = ui.openModal((close) => <SettingsModal close={close} />, { className: 'mod-settings' });
  tabStore.setState({ id });
}

function SettingsModal({ close }: { close: () => void }) {
  const { tab } = useSyncExternalStore(tabStore.subscribe, tabStore.getState);
  const dev = useDevice();
  const [showNav, setShowNav] = useState(true);
  const phone = dev.phone;
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => { contentRef.current?.scrollTo(0, 0); }, [tab]);
  const page = tab === 'editor' ? <EditorPage /> : tab === 'files' ? <FilesPage /> : tab === 'appearance' ? <AppearancePage /> : tab === 'hotkeys' ? <HotkeysPage />
    : tab === 'core-plugins' ? <PluginsPage /> : tab === 'sync' ? <SyncPage /> : <AboutPage />;
  void close;
  return (
    <div className={'vertical-tabs-container' + (phone ? ' is-phone' : '')}>
      {(!phone || showNav) && (
        <div className="vertical-tab-header">
          <div className="vertical-tab-header-group">
            <div className="vertical-tab-header-group-title">Options</div>
            <div className="vertical-tab-header-group-items">
              {TABS.map((t) => (
                <div key={t.id} className={'vertical-tab-nav-item' + (tab === t.id ? ' is-active' : '')} onClick={() => { tabStore.setState({ tab: t.id }); setShowNav(false); }}>
                  <Icon name={t.icon} size={16} className="vertical-tab-nav-item-icon" />{t.name}
                  {phone && <Icon name="chevron-right" size={16} className="vertical-tab-nav-item-chevron" />}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {(!phone || !showNav) && (
        <div className="vertical-tab-content-container" ref={contentRef}>
          <div className="vertical-tab-content">
            {phone && <div className="k-settings-back" onClick={() => setShowNav(true)}><Icon name="chevron-left" size={18} /> Settings</div>}
            {page}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------ Editor ------------------------------ */
function EditorPage() {
  const [view, setView] = useAppSetting<string>('defaultViewMode', 'source');
  const [live, setLive] = useAppSetting<boolean>('livePreview', true);
  const [readable, setReadable] = useAppSetting<boolean>('readableLineLength', true);
  const [lineNo, setLineNo] = useAppSetting<boolean>('showLineNumber', false);
  const [spell, setSpell] = useAppSetting<boolean>('spellcheck', true);
  const [fm, setFm] = useAppSetting<boolean>('showFrontmatter', true);
  const [fh, setFh] = useAppSetting<boolean>('foldHeading', true);
  const [fi, setFi] = useAppSetting<boolean>('foldIndent', true);
  const [useTab, setUseTab] = useAppSetting<boolean>('useTab', true);
  const [tabSize, setTabSize] = useAppSetting<number>('tabSize', 4);
  const [strict, setStrict] = useAppSetting<boolean>('strictLineBreaks', false);
  return (
    <>
      <Heading>Editor</Heading>
      <Setting name="Default view for new tabs" desc="Open notes in the editor or in reading view."><Dropdown value={view} onChange={setView} options={[{ value: 'source', label: 'Editing view' }, { value: 'preview', label: 'Reading view' }]} /></Setting>
      <Setting name="Default editing mode" desc="Live Preview hides Markdown syntax away from the cursor; Source mode shows it all."><Dropdown value={live ? 'live' : 'source'} onChange={(v) => setLive(v === 'live')} options={[{ value: 'live', label: 'Live Preview' }, { value: 'source', label: 'Source mode' }]} /></Setting>
      <Setting name="Readable line length" desc="Limit the width of lines for easier reading."><Toggle value={readable} onChange={setReadable} /></Setting>
      <Setting name="Strict line breaks" desc="Markdown specs ignore single line breaks. Turn on to render them."><Toggle value={strict} onChange={setStrict} /></Setting>
      <Setting name="Show line number" desc="Show line numbers in the editor gutter."><Toggle value={lineNo} onChange={setLineNo} /></Setting>
      <Setting name="Spellcheck" desc="Use the browser's spell checker."><Toggle value={spell} onChange={setSpell} /></Setting>
      <Setting name="Properties in document" desc="Show the properties (frontmatter) editor at the top of notes."><Toggle value={fm} onChange={setFm} /></Setting>
      <Setting name="Fold heading" desc="Allow folding headings."><Toggle value={fh} onChange={setFh} /></Setting>
      <Setting name="Fold indent" desc="Allow folding nested lists."><Toggle value={fi} onChange={setFi} /></Setting>
      <Setting name="Indent using tabs" desc="Use tabs instead of spaces for indentation."><Toggle value={useTab} onChange={setUseTab} /></Setting>
      <Setting name="Tab indent size" desc="Number of spaces a tab is equal to."><Slider value={tabSize} min={2} max={8} onChange={setTabSize} /></Setting>
    </>
  );
}

/* ------------------------------ Files & links ------------------------------ */
function FilesPage() {
  const [loc, setLoc] = useAppSetting<string>('newFileLocation', 'root');
  const [folder, setFolder] = useAppSetting<string>('newFileFolderPath', '');
  const [att, setAtt] = useAppSetting<string>('attachmentFolderPath', 'attachments');
  const [md, setMd] = useAppSetting<boolean>('useMarkdownLinks', false);
  const [upd, setUpd] = useAppSetting<boolean>('alwaysUpdateLinks', true);
  const [pd, setPd] = useAppSetting<boolean>('promptDelete', false);
  return (
    <>
      <Heading>Files and links</Heading>
      <Setting name="Default location for new notes" desc="Where newly created notes are placed.">
        <Dropdown value={loc} onChange={setLoc} options={[{ value: 'root', label: 'Vault folder' }, { value: 'current', label: 'Same folder as current file' }, { value: 'folder', label: 'In the folder specified below' }]} />
      </Setting>
      {loc === 'folder' && <Setting name="Folder to create new notes in" desc="Newly created notes will appear under this folder."><TextField value={folder} placeholder="Example: folder1/folder2" onCommit={setFolder} /></Setting>}
      <Setting name="Default location for new attachments" desc={'Where pasted or uploaded images, PDFs and other files are saved. Use "/" for the vault root, "./" for the note\'s folder, or "./assets" for a subfolder of it.'}>
        <TextField value={att} placeholder="attachments" onCommit={setAtt} />
      </Setting>
      <Setting name="Use [[Wikilinks]]" desc="Turn off to insert standard Markdown links ([text](path)) instead of wikilinks and embeds."><Toggle value={!md} onChange={(v) => setMd(!v)} /></Setting>
      <Setting name="Automatically update internal links" desc="Update links in other notes when a file is renamed or moved."><Toggle value={upd} onChange={setUpd} /></Setting>
      <Setting name="Confirm file deletion" desc="Ask before deleting a file. Deleted files go to the .trash folder of the vault."><Toggle value={pd} onChange={setPd} /></Setting>
    </>
  );
}

/* ------------------------------ Appearance ------------------------------ */
function AppearancePage() {
  const a = useConfig<AppearanceConfig>('appearance');
  const { themes, snippets, scheme } = useThemeStore();
  const set = (p: Partial<AppearanceConfig>) => themeManager.update(p);
  const accent = a.accentColor || hslToHex(254, 80, 68);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  void scheme;
  const upload = async (f: File | undefined) => {
    if (!f) return;
    const suggested = f.name.replace(/\.css$/i, '').replace(/^theme$/i, '') || 'My theme';
    const name = await promptText({ title: 'Theme name', value: suggested, cta: 'Install', description: 'The theme is installed to .obsidian/themes/<name>/theme.css in the vault.' });
    if (!name?.trim()) return;
    setBusy(true);
    try { await themeManager.uploadTheme(name.trim(), f); themeManager.setCssTheme(name.trim()); workspace.notice(`Theme "${name.trim()}" installed.`); }
    catch (e) { workspace.notice('Upload failed: ' + (e as Error).message); } finally { setBusy(false); }
  };
  const newSnippet = async () => {
    const name = await promptText({ title: 'New CSS snippet', placeholder: 'snippet name', cta: 'Create' });
    if (!name?.trim()) return;
    const n = name.trim().replace(/\.css$/i, '');
    try { await api.putSnippet(n, `/* ${n} */\n`); await themeManager.refreshLists(); workspace.notice(`Snippet "${n}" created in .obsidian/snippets. Edit it as a vault file or upload CSS via the API.`, 6000); }
    catch (e) { workspace.notice((e as Error).message); }
  };
  return (
    <>
      <Heading>Appearance</Heading>
      <Setting name="Base color scheme" desc="Choose Keesidian's default color scheme.">
        <Dropdown value={a.theme ?? 'obsidian'} onChange={(v) => set({ theme: v })} options={[{ value: 'system', label: 'Adapt to system' }, { value: 'obsidian', label: 'Dark' }, { value: 'moonstone', label: 'Light' }]} />
      </Setting>
      <Setting name="Accent color" desc="Choose the accent color used throughout the app.">
        <input type="color" value={accent} onChange={(e) => set({ accentColor: e.target.value })} />
        <button className="clickable-icon" aria-label="Restore default" title="Restore default" onClick={() => set({ accentColor: '' })} disabled={!a.accentColor}><Icon name="rotate-ccw" size={16} /></button>
      </Setting>
      <Setting heading name="Themes" />
      <Setting name="Theme" desc="Select a theme from your vault's .obsidian/themes folder. Obsidian community themes are supported.">
        <Dropdown value={a.cssTheme ?? ''} onChange={(v) => themeManager.setCssTheme(v)}
          options={[{ value: '', label: 'Default' }, ...themes.map((t) => ({ value: t.dir, label: t.manifest.name || t.dir })),
            ...(a.cssTheme && !themes.some((t) => t.dir === a.cssTheme) ? [{ value: a.cssTheme, label: a.cssTheme + ' (missing)' }] : [])]} />
        <button className="clickable-icon" aria-label="Browse community themes" title="Browse community themes" onClick={() => openCommunityThemes()}><Icon name="globe" size={16} /></button>
      </Setting>
      <Setting name="Browse community themes" desc="Install any of the 300+ Obsidian community themes with one click."><Button cta onClick={() => openCommunityThemes()}>Browse</Button></Setting>
      <Setting name="Upload theme.css" desc="Install a theme from a CSS file on this device.">
        <input ref={fileRef} type="file" accept=".css,text/css" style={{ display: 'none' }} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
        <Button disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? 'Uploading…' : 'Choose file'}</Button>
      </Setting>
      {themes.map((t) => (
        <Setting key={t.dir} className="k-theme-row" name={<>{t.manifest.name || t.dir}{a.cssTheme === t.dir && <span className="flair mod-pop">Active</span>}</>}
          desc={[t.manifest.version && 'v' + t.manifest.version, t.manifest.author && 'by ' + t.manifest.author, !t.hasCss && 'no theme.css'].filter(Boolean).join(' · ')}>
          {a.cssTheme !== t.dir && <Button onClick={() => themeManager.setCssTheme(t.dir)}>Use</Button>}
          <button className="clickable-icon" aria-label="Uninstall theme" title="Uninstall" onClick={async () => { if (await confirmDialog({ title: 'Uninstall theme', message: `Remove "${t.manifest.name || t.dir}" from the vault?`, cta: 'Uninstall', danger: true })) await themeManager.deleteTheme(t.dir); }}><Icon name="trash-2" size={16} /></button>
        </Setting>
      ))}
      <Setting heading name="Font" />
      <Setting name="Font size" desc="Adjust the base font size of notes (Obsidian: Quick font size adjustment).">
        <Slider value={a.baseFontSize ?? 16} min={10} max={30} onChange={(v) => set({ baseFontSize: v, baseFontSizeAction: true })} />
        <button className="clickable-icon" aria-label="Restore default" title="Restore default" onClick={() => set({ baseFontSize: 16 })}><Icon name="rotate-ccw" size={16} /></button>
      </Setting>
      <Setting name="Interface font" desc="Override the font used by the application interface."><TextField value={a.interfaceFontFamily ?? ''} placeholder="Default" onCommit={(v) => set({ interfaceFontFamily: v })} width={200} /></Setting>
      <Setting name="Text font" desc="Font used for reading and editing notes."><TextField value={a.textFontFamily ?? ''} placeholder="Default" onCommit={(v) => set({ textFontFamily: v })} width={200} /></Setting>
      <Setting name="Monospace font" desc="Font used for code blocks and source mode."><TextField value={a.monospaceFontFamily ?? ''} placeholder="Default" onCommit={(v) => set({ monospaceFontFamily: v })} width={200} /></Setting>
      <Setting heading name="Interface" />
      <Setting name="Show inline title" desc="Display the note title above the content."><Toggle value={a.showInlineTitle !== false} onChange={(v) => set({ showInlineTitle: v })} /></Setting>
      <Setting name="Show tab title bar" desc="Display the header at the top of every tab."><Toggle value={a.showViewHeader !== false} onChange={(v) => set({ showViewHeader: v })} /></Setting>
      <Setting name="Show ribbon" desc="Display the vertical toolbar on the side of the window."><Toggle value={a.showRibbon !== false} onChange={(v) => set({ showRibbon: v })} /></Setting>
      <Setting heading name="CSS snippets" />
      <Setting name="CSS snippets" desc="Custom CSS from .obsidian/snippets. Changes apply immediately.">
        <button className="clickable-icon" aria-label="Reload snippets" title="Reload snippets" onClick={() => void themeManager.reloadSnippets()}><Icon name="refresh-cw" size={16} /></button>
        <button className="clickable-icon" aria-label="New snippet" title="New snippet" onClick={() => void newSnippet()}><Icon name="plus" size={16} /></button>
      </Setting>
      {snippets.length === 0 && <div className="setting-item-description k-empty-note">No CSS snippets found. Add .css files to the vault's <code>.obsidian/snippets</code> folder.</div>}
      {snippets.map((s) => (
        <Setting key={s.name} name={s.name}>
          <Toggle value={(a.enabledCssSnippets ?? []).includes(s.name)} onChange={(v) => themeManager.toggleSnippet(s.name, v)} />
          <button className="clickable-icon" aria-label="Delete snippet" title="Delete snippet" onClick={async () => { if (await confirmDialog({ title: 'Delete snippet', message: `Delete "${s.name}.css"?`, cta: 'Delete', danger: true })) { themeManager.toggleSnippet(s.name, false); await api.deleteSnippet(s.name); await themeManager.refreshLists(); } }}><Icon name="trash-2" size={16} /></button>
        </Setting>
      ))}
    </>
  );
}

/* ------------------------------ Hotkeys ------------------------------ */
function HotkeysPage() {
  const [filter, setFilter] = useState('');
  const [onlyCustom, setOnlyCustom] = useState(false);
  const [rec, setRec] = useState<string | null>(null);
  const custom = useConfig('hotkeys');
  const all = useMemo(() => commands.all().filter((c) => !c.plugin || true).sort((a, b) => a.name.localeCompare(b.name)), []);
  const list = all.filter((c) => (!filter || c.name.toLowerCase().includes(filter.toLowerCase())) && (!onlyCustom || isCustomized(c.id)));
  void custom;
  const write = (id: string, keys: Hotkey[] | null) => {
    const cur = { ...vault.getConfig('hotkeys') } as Record<string, unknown>;
    if (keys === null) delete cur[id]; else cur[id] = keys;
    vault.setConfig('hotkeys', cur);
  };
  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { setRec(null); return; }
      const hk = eventToHotkey(e); if (!hk) return;
      const c = commands.get(rec)!; const cur = effectiveHotkeys(c);
      if (!cur.some((x) => sameHotkey(x, hk))) write(rec, [...cur, hk]);
      setRec(null);
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [rec]);
  const conflicts = (c: Command, h: Hotkey) => all.filter((o) => o.id !== c.id && effectiveHotkeys(o).some((x) => sameHotkey(x, h))).map((o) => o.name);
  return (
    <>
      <Heading>Hotkeys</Heading>
      <div className="setting-item k-hotkey-filter">
        <input type="search" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="k-inline-check"><input type="checkbox" checked={onlyCustom} onChange={(e) => setOnlyCustom(e.target.checked)} /> Customized only</label>
      </div>
      <div className="hotkey-list-container">
        {list.map((c) => {
          const keys = effectiveHotkeys(c);
          return (
            <div key={c.id} className={'setting-item' + (rec === c.id ? ' k-hotkey-recording' : '')}>
              <div className="setting-item-info"><div className="setting-item-name">{c.name}</div></div>
              <div className="setting-item-control">
                <div className="setting-command-hotkeys">
                  {keys.map((h, i) => {
                    const cf = conflicts(c, h);
                    return (
                      <span key={i} className={'setting-hotkey' + (cf.length ? ' has-conflict' : '')} title={cf.length ? 'Also used by: ' + cf.join(', ') : undefined}>
                        {hotkeyLabel(h)}
                        <span className="setting-hotkey-icon setting-delete-hotkey" role="button" aria-label="Delete hotkey" onClick={() => write(c.id, keys.filter((_, j) => j !== i))}><Icon name="x" size={12} /></span>
                      </span>
                    );
                  })}
                  {rec === c.id && <span className="setting-hotkey mod-active">Press a hotkey… (Esc to cancel)</span>}
                  {keys.length === 0 && rec !== c.id && <span className="setting-hotkey-none">Blank</span>}
                </div>
                <span className="setting-add-hotkey-button clickable-icon" role="button" aria-label="Customize this hotkey" onClick={() => setRec(rec === c.id ? null : c.id)}><Icon name="plus" size={16} /></span>
                {isCustomized(c.id) && <span className="setting-restore-hotkey-button clickable-icon" role="button" aria-label="Restore default" onClick={() => write(c.id, null)}><Icon name="rotate-ccw" size={16} /></span>}
              </div>
            </div>
          );
        })}
        {list.length === 0 && <div className="setting-item-description k-empty-note">No commands match.</div>}
      </div>
    </>
  );
}

/* ------------------------------ Core plugins ------------------------------ */
const PLUGINS: { id: string; name: string; desc: string }[] = [
  { id: 'file-explorer', name: 'Files', desc: 'Browse and manage the files of the vault.' },
  { id: 'global-search', name: 'Search', desc: 'Search for keywords across all notes (Obsidian search syntax).' },
  { id: 'switcher', name: 'Quick switcher', desc: 'Jump between notes by typing part of a name.' },
  { id: 'graph', name: 'Graph view', desc: 'Visualize relationships between your notes.' },
  { id: 'backlink', name: 'Backlinks', desc: 'Show which notes link to the current note.' },
  { id: 'outgoing-link', name: 'Outgoing links', desc: 'Show links from the current note.' },
  { id: 'tag-pane', name: 'Tags view', desc: 'List all tags with counts.' },
  { id: 'page-preview', name: 'Page preview', desc: 'Hold Ctrl/Cmd and hover a link to preview the note.' },
  { id: 'daily-notes', name: 'Daily notes', desc: 'Create a note for each day.' },
  { id: 'templates', name: 'Templates', desc: 'Insert predefined snippets with {{date}}, {{time}} and {{title}}.' },
  { id: 'command-palette', name: 'Command palette', desc: 'Run any command by name.' },
  { id: 'outline', name: 'Outline', desc: 'Table of contents of the current note.' },
  { id: 'word-count', name: 'Word count', desc: 'Show word and character counts in the status bar.' },
  { id: 'bookmarks', name: 'Bookmarks', desc: 'Bookmark files for quick access.' },
  { id: 'properties', name: 'Properties view', desc: 'Edit the properties of the current note in a panel.' },
  { id: 'random-note', name: 'Random note', desc: 'Open a random note.' },
];
function PluginsPage() {
  const cfg = useConfig<Record<string, boolean>>('core-plugins');
  const daily = useConfig<{ folder?: string; format?: string; template?: string }>('daily-notes');
  const tpl = useConfig<{ folder?: string; dateFormat?: string; timeFormat?: string }>('templates');
  const enabled = (id: string) => (cfg[id] ?? DEFAULT_CORE_PLUGINS[id]) === true;
  const toggle = (id: string, v: boolean) => vault.setConfig('core-plugins', { ...DEFAULT_CORE_PLUGINS, ...cfg, [id]: v });
  return (
    <>
      <Heading>Core plugins</Heading>
      {PLUGINS.map((p) => (
        <div key={p.id}>
          <Setting name={p.name} desc={p.desc}><Toggle value={enabled(p.id)} onChange={(v) => toggle(p.id, v)} /></Setting>
          {p.id === 'daily-notes' && enabled(p.id) && (
            <div className="k-plugin-options">
              <Setting name="New file location" desc="Folder for new daily notes."><TextField value={daily.folder ?? ''} placeholder="Example: Daily" onCommit={(v) => vault.setConfig('daily-notes', { ...daily, folder: v.trim().replace(/^\/+|\/+$/g, '') })} /></Setting>
              <Setting name="Date format" desc="Uses moment.js tokens, e.g. YYYY-MM-DD."><TextField value={daily.format ?? ''} placeholder="YYYY-MM-DD" onCommit={(v) => vault.setConfig('daily-notes', { ...daily, format: v })} /></Setting>
              <Setting name="Template file location" desc="Note whose content seeds new daily notes."><TextField value={daily.template ?? ''} placeholder="Example: Templates/Daily" onCommit={(v) => vault.setConfig('daily-notes', { ...daily, template: v })} /></Setting>
            </div>
          )}
          {p.id === 'templates' && enabled(p.id) && (
            <div className="k-plugin-options">
              <Setting name="Template folder location" desc="Notes in this folder are offered by “Insert template”."><TextField value={tpl.folder ?? ''} placeholder="Example: Templates" onCommit={(v) => vault.setConfig('templates', { ...tpl, folder: v.trim().replace(/^\/+|\/+$/g, '') })} /></Setting>
              <Setting name="Date format" desc="Format of {{date}}."><TextField value={tpl.dateFormat ?? ''} placeholder="YYYY-MM-DD" onCommit={(v) => vault.setConfig('templates', { ...tpl, dateFormat: v })} /></Setting>
              <Setting name="Time format" desc="Format of {{time}}."><TextField value={tpl.timeFormat ?? ''} placeholder="HH:mm" onCommit={(v) => vault.setConfig('templates', { ...tpl, timeFormat: v })} /></Setting>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

/* ------------------------------ Sync ------------------------------ */
function SyncPage() {
  const sync = useSyncStatus();
  const current = serverBase();
  const [url, setUrl] = useState(current);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const stats = useVault((v) => ({ files: v.entries.filter((e) => e.type === 'file').length, folders: v.entries.filter((e) => e.type === 'folder').length, bytes: v.entries.reduce((a, e) => a + (e.type === 'file' ? e.size : 0), 0) }));
  const runTest = async () => {
    setTesting(true); setTest(null);
    const r = await testServer(url || location.origin);
    setTest(r.ok ? { ok: true, text: `Connected to Keesidian server${r.version ? ' v' + r.version : ''} (${r.ms} ms).` } : { ok: false, text: r.error ?? 'Failed' });
    setTesting(false);
  };
  const save = async () => {
    const n = normalizeServerUrl(url);
    if (n) { const r = await testServer(n); if (!r.ok && !(await confirmDialog({ title: 'Server not reachable', message: `${r.error} Save this address anyway?`, cta: 'Save anyway' }))) return; }
    setServerBase(n); location.reload();
  };
  const stateText = sync.state === 'synced' ? 'Synced' : sync.state === 'syncing' ? 'Syncing' : 'Offline';
  return (
    <>
      <Heading>Sync</Heading>
      <Setting name="Server address" desc={current ? 'Address of your Keesidian server (e.g. http://192.168.1.10:8787).' : 'Empty = the server this page was loaded from.'}>
        <TextField value={url} placeholder="same origin" onCommit={setUrl} width={240} />
        <Button onClick={() => void runTest()} disabled={testing}>{testing ? 'Testing…' : 'Test connection'}</Button>
      </Setting>
      {test && <div className={'k-test-result ' + (test.ok ? 'is-ok' : 'is-error')}>{test.text}</div>}
      <Setting name="Save server address" desc="The app reloads and connects to the new server. Each server keeps its own offline cache."><Button cta disabled={normalizeServerUrl(url) === current} onClick={() => void save()}>Save and reconnect</Button></Setting>
      <Setting heading name="Status" />
      <Setting name="Connection"><span className={'k-sync-pill is-' + sync.state}>{stateText}</span><span className="setting-item-description">{sync.connected ? 'live (WebSocket)' : 'no live connection'}</span></Setting>
      <Setting name="Pending changes" desc="Edits waiting to be sent to the server. They are stored on this device and sent automatically."><span>{sync.pending}</span></Setting>
      <Setting name="Last sync" desc={sync.error ? 'Last error: ' + sync.error : undefined}><span>{sync.lastSyncAt ? new Date(sync.lastSyncAt).toLocaleTimeString() : '—'}</span></Setting>
      <Setting name="Vault" desc={`Journal revision ${sync.lastRev}`}><span>{stats.files} files · {stats.folders} folders · {fmtBytes(stats.bytes)}</span></Setting>
      <Setting name="Client ID" desc="Identifies this device to the server so it can skip echoing your own changes."><code>{clientId()}</code></Setting>
      <Setting heading name="Maintenance" />
      <Setting name="Force resync" desc="Download the complete file list again and reload every open note from the server. Unsynced local edits are kept."><Button disabled={resyncing} onClick={async () => { setResyncing(true); try { await vault.forceResync(); workspace.notice('Resynced with the server.', 2500); } catch (e) { workspace.notice('Resync failed: ' + (e as Error).message); } finally { setResyncing(false); } }}>{resyncing ? 'Syncing…' : 'Force resync'}</Button></Setting>
      <Setting name="Sync now" desc="Send pending edits immediately."><Button onClick={() => vault.flush()}>Sync now</Button></Setting>
      <Setting name="Clear local cache" desc="Delete the offline copy stored on this device (including unsynced edits!) and reload."><Button warning onClick={async () => { if (await confirmDialog({ title: 'Clear local cache', message: sync.pending ? `${sync.pending} change(s) have not reached the server and will be lost.` : 'The offline cache is deleted and downloaded again.', cta: 'Clear and reload', danger: true })) { await vault.clearLocalData(); location.reload(); } }}>Clear cache</Button></Setting>
    </>
  );
}

/* ------------------------------ About ------------------------------ */
function AboutPage() {
  const [info, setInfo] = useState<{ version: string; rev: number } | null>(null);
  useEffect(() => { api.health().then((h) => setInfo({ version: h.version, rev: h.rev })).catch(() => setInfo(null)); }, []);
  return (
    <>
      <Heading>About</Heading>
      <div className="k-about">
        <img src={vaultAsset('favicon.svg')} alt="" width={72} height={72} />
        <div className="k-about-name">Keesidian</div>
        <div className="setting-item-description">A self-hosted, Obsidian-compatible knowledge base. Your notes are plain Markdown files stored on your own server.</div>
      </div>
      <Setting name="Server version"><span>{info ? info.version : 'unreachable'}</span></Setting>
      <Setting name="Web app"><span>{String(import.meta.env.VITE_APP_VERSION ?? '1.0.0')}</span></Setting>
      <Setting name="Compatibility" desc="Uses Obsidian's vault format (.obsidian folder), link syntax, CSS variables and DOM classes, so Obsidian themes and CSS snippets work."><span /></Setting>
    </>
  );
}
function vaultAsset(name: string): string { return (import.meta.env.BASE_URL || '/') + name; }
