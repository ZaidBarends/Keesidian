import { useEffect } from 'react';
import { needsServerSetup } from './api/client';
import { vault, useVault, useVaultReady } from './store/vault';
import { useDevice } from './lib/device';
import { MainWorkspace, SidebarSplit } from './layout/WorkspaceView';
import { MobileDrawers, MobileNavbar, MobileToolbar, Ribbon, StatusBar } from './layout/Chrome';
import { HoverPreview, ModalHost, NoticeHost } from './layout/Hosts';
import { MenuHost } from './layout/Menu';
import { ConnectScreen, LoadingSplash } from './lib/Splash';
import { hasSavedLayout, layoutActions, useLayout } from './layout/layoutStore';
import { workspace } from './layout/workspace';
import { ui, uiStore } from './store/ui';
import { stem } from './lib/path';
import { useConfig } from './store/vault';
import type { AppearanceConfig } from './contract';

export default function App() {
  if (needsServerSetup()) return <ConnectScreen firstRun />;
  return <Shell />;
}

function Shell() {
  const { ready, error } = useVaultReady();
  const dev = useDevice();
  const appearance = useConfig<AppearanceConfig>('appearance');
  const activeFile = useLayout((s) => s.activeFile);
  useVault((v) => v.config);

  // first launch on this device: open the Welcome note
  useEffect(() => {
    if (!ready || hasSavedLayout()) return;
    const w = vault.entries.find((e) => e.type === 'file' && /^welcome\.md$/i.test(e.path));
    if (w) workspace.openFile(w.path);
  }, [ready]);
  useEffect(() => { document.title = activeFile ? `${stem(activeFile)} - Keesidian` : 'Keesidian'; }, [activeFile]);

  if (!ready) return error ? <ConnectScreen error={error} onRetry={() => vault.retryBoot()} /> : <LoadingSplash />;
  return (
    <div className="app-container">
      <div className="horizontal-main-container">
        <div className="workspace">
          {!dev.mobile && appearance.showRibbon !== false && <Ribbon />}
          {!dev.mobile && <SidebarSplit side="left" />}
          <MainWorkspace />
          {!dev.mobile && <SidebarSplit side="right" />}
          {dev.mobile && <MobileDrawers />}
        </div>
      </div>
      {dev.mobile ? <><MobileToolbar /><MobileNavbar /></> : <StatusBar />}
      <MenuHost />
      <ModalHost />
      <NoticeHost />
      <HoverPreview />
    </div>
  );
}

/** Android back button / browser back: close transient UI first, then walk tab history. Returns true when handled. */
export function handleBack(): boolean {
  const s = uiStore.getState();
  if (s.menu) { ui.closeMenu(); return true; }
  if (s.modals.length) { ui.closeTopModal(); return true; }
  if (s.leftDrawer || s.rightDrawer) { ui.setDrawer('left', false); ui.setDrawer('right', false); return true; }
  const l = layoutActions.targetLeaf();
  if (l && layoutActions.canBack(l.id)) { layoutActions.back(l.id); return true; }
  return false;
}
