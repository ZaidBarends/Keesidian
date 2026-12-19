import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/obsidian-base.css';
import './styles/keesidian.css';
import App, { handleBack } from './App';
import { needsServerSetup } from './api/client';
import { vault, onVaultEvent } from './store/vault';
import { themeManager } from './themes/themeManager';
import { startDeviceWatcher } from './lib/device';
import { registerBuiltinCommands } from './commands/builtin';
import { installHotkeys } from './commands/registry';
import { workspace } from './layout/workspace';
import { preloadViews } from './layout/LeafContent';

declare global { interface Window { keesidianBack?: () => boolean } }

themeManager.bootstrap();
startDeviceWatcher();
registerBuiltinCommands();
installHotkeys();

if (!needsServerSetup()) {
  void vault.init().then(() => { workspace.start(); themeManager.start(); preloadViews(); });
  onVaultEvent('error', (m) => workspace.notice(m ?? 'Sync error', 7000));
}

// back navigation: Android shell calls window.keesidianBack(); browsers use a history guard entry
window.keesidianBack = handleBack;
try {
  history.pushState({ keesidian: 1 }, '');
  window.addEventListener('popstate', () => { if (handleBack()) history.pushState({ keesidian: 1 }, ''); });
} catch { /* sandboxed */ }

// dropping a file anywhere that doesn't handle it must not navigate away from the app
for (const t of ['dragover', 'drop'] as const) {
  window.addEventListener(t, (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
