import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'react';
import type { AppearanceConfig, CommunityTheme, ThemeInfo } from '../contract';
import { api } from '../api/client';
import { onVaultEvent, vault } from '../store/vault';

const LS_APPEARANCE = 'keesidian.appearance';
const LS_THEME_CSS = 'keesidian.themeCss';
const THEME_ID = 'obsidian-theme';
const SNIPPET_PREFIX = 'obsidian-snippet-';

export interface ThemeStoreState { themes: ThemeInfo[]; snippets: { name: string }[]; loaded: boolean; scheme: 'dark' | 'light'; }
export const themeStore = createStore<ThemeStoreState>(() => ({ themes: [], snippets: [], loaded: false, scheme: 'dark' }));
export function useThemeStore(): ThemeStoreState { return useSyncExternalStore(themeStore.subscribe, themeStore.getState); }

const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const cssCache = new Map<string, string>();
let appliedThemeKey = '';
let snippetSig = '';
let observer: MutationObserver | null = null;
let reorderQueued = false;

function readLs(): AppearanceConfig { try { return JSON.parse(localStorage.getItem(LS_APPEARANCE) || '{}'); } catch { return {}; } }

export function hexToHsl(hex: string): { h: number; s: number; l: number } | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim()); if (!m) return null;
  let v = m[1]; if (v.length === 3) v = v.split('').map((c) => c + c).join('');
  const r = parseInt(v.slice(0, 2), 16) / 255; const g = parseInt(v.slice(2, 4), 16) / 255; const b = parseInt(v.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const l = (max + min) / 2; let h = 0; let s = 0;
  if (max !== min) {
    const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0); else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}
export function hslToHex(h: number, s: number, l: number): string {
  s /= 100; l /= 100; const k = (n: number) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
  const f = (n: number) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0');
  return '#' + f(0) + f(8) + f(4);
}

function styleEl(id: string): HTMLStyleElement {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) { el = document.createElement('style'); el.id = id; document.head.appendChild(el); }
  return el;
}
function ours(n: Node): boolean { return n instanceof HTMLElement && (n.id === THEME_ID || n.id.startsWith(SNIPPET_PREFIX)); }
/** keep theme + snippets after every other stylesheet (lazy chunks append their CSS later) */
function reorder() {
  reorderQueued = false;
  const theme = document.getElementById(THEME_ID); if (theme) document.head.appendChild(theme);
  document.head.querySelectorAll<HTMLStyleElement>(`style[id^="${SNIPPET_PREFIX}"]`).forEach((el) => document.head.appendChild(el));
}
function watchHead() {
  if (observer) return;
  observer = new MutationObserver((muts) => {
    if (reorderQueued) return;
    for (const m of muts) for (const n of Array.from(m.addedNodes)) {
      if ((n instanceof HTMLStyleElement || n instanceof HTMLLinkElement) && !ours(n)) { reorderQueued = true; queueMicrotask(reorder); return; }
    }
  });
  observer.observe(document.head, { childList: true });
}

function resolveScheme(a: AppearanceConfig): 'dark' | 'light' {
  if (a.theme === 'moonstone') return 'light';
  if (a.theme === 'system') return mq?.matches === false ? 'light' : 'dark';
  return 'dark';
}

async function loadThemeCss(name: string): Promise<string | null> {
  if (cssCache.has(name)) return cssCache.get(name)!;
  try {
    const css = await api.themeCss(name);
    cssCache.set(name, css);
    try { localStorage.setItem(LS_THEME_CSS, JSON.stringify({ name, css })); } catch { /* quota */ }
    return css;
  } catch {
    try { const c = JSON.parse(localStorage.getItem(LS_THEME_CSS) || 'null'); if (c && c.name === name) return c.css as string; } catch { /* ignore */ }
    return null;
  }
}

const ACCENT_VARS = ['--accent-h', '--accent-s', '--accent-l'];

export const themeManager = {
  /** apply the locally cached appearance immediately (before the vault answers) to avoid a flash */
  bootstrap() {
    watchHead();
    const a = readLs();
    this.applyBody(a);
    try {
      const c = JSON.parse(localStorage.getItem(LS_THEME_CSS) || 'null');
      if (c && a.cssTheme && c.name === a.cssTheme) { styleEl(THEME_ID).textContent = c.css; cssCache.set(c.name, c.css); appliedThemeKey = c.name; }
    } catch { /* ignore */ }
    mq?.addEventListener?.('change', () => { if (this.appearance().theme === 'system') this.applyBody(this.appearance()); });
  },
  start() {
    void this.refreshLists();
    void this.apply();
    onVaultEvent('config', (n) => { if (n === 'appearance') void this.apply(); });
    onVaultEvent('themes', () => { cssCache.clear(); appliedThemeKey = ''; snippetSig = ''; void this.refreshLists().then(() => this.apply()); });
    onVaultEvent('ready', () => { void this.refreshLists(); });
  },
  appearance(): AppearanceConfig {
    const c = vault.getConfig('appearance') as AppearanceConfig;
    return Object.keys(c).length ? c : readLs();
  },
  scheme(): 'dark' | 'light' { return resolveScheme(this.appearance()); },
  applyBody(a: AppearanceConfig) {
    const b = document.body; const scheme = resolveScheme(a);
    b.classList.toggle('theme-dark', scheme === 'dark'); b.classList.toggle('theme-light', scheme === 'light');
    document.documentElement.style.colorScheme = scheme;
    if (themeStore.getState().scheme !== scheme) themeStore.setState({ scheme });
    const hsl = a.accentColor ? hexToHsl(a.accentColor) : null;
    if (hsl) { b.style.setProperty('--accent-h', String(hsl.h)); b.style.setProperty('--accent-s', hsl.s + '%'); b.style.setProperty('--accent-l', hsl.l + '%'); }
    else ACCENT_VARS.forEach((v) => b.style.removeProperty(v));
    if (a.baseFontSize && a.baseFontSize !== 16) b.style.setProperty('--font-text-size', a.baseFontSize + 'px'); else b.style.removeProperty('--font-text-size');
    const fam = (v: string, val?: string) => { if (val && val.trim()) b.style.setProperty(v, val.trim()); else b.style.removeProperty(v); };
    fam('--font-interface-override', a.interfaceFontFamily); fam('--font-text-override', a.textFontFamily); fam('--font-monospace-override', a.monospaceFontFamily);
    b.classList.toggle('show-inline-title', a.showInlineTitle !== false);
    b.classList.toggle('is-translucent', false);
    b.classList.toggle('hide-view-header', a.showViewHeader === false);
    b.classList.toggle('hide-ribbon', a.showRibbon === false);
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', scheme === 'dark' ? '#1e1e1e' : '#ffffff');
  },
  /** (re)apply everything: body classes, theme CSS and snippets */
  async apply() {
    const a = this.appearance();
    try { localStorage.setItem(LS_APPEARANCE, JSON.stringify(a)); } catch { /* ignore */ }
    this.applyBody(a);
    const name = a.cssTheme || '';
    if (name !== appliedThemeKey) {
      if (!name) { styleEl(THEME_ID).textContent = ''; appliedThemeKey = ''; }
      else {
        const css = await loadThemeCss(name);
        if ((this.appearance().cssTheme || '') === name) { styleEl(THEME_ID).textContent = css ?? ''; appliedThemeKey = name; }
      }
    }
    const want = (a.enabledCssSnippets ?? []).filter((s) => typeof s === 'string');
    const sig = want.join('\n');
    if (sig !== snippetSig) {
      snippetSig = sig;
      document.head.querySelectorAll(`style[id^="${SNIPPET_PREFIX}"]`).forEach((el) => { if (!want.includes(el.id.slice(SNIPPET_PREFIX.length))) el.remove(); });
      await Promise.all(want.map(async (n) => {
        try { const css = await api.snippetCss(n); styleEl(SNIPPET_PREFIX + n).textContent = css; } catch { /* missing snippet */ }
      }));
    }
    reorder();
  },
  async reloadSnippets() { snippetSig = ''; document.head.querySelectorAll(`style[id^="${SNIPPET_PREFIX}"]`).forEach((el) => el.remove()); await this.refreshLists(); await this.apply(); },
  async refreshLists() {
    try {
      const [themes, snippets] = await Promise.all([api.themes().catch(() => themeStore.getState().themes), api.snippets().catch(() => themeStore.getState().snippets)]);
      themeStore.setState({ themes, snippets, loaded: true });
    } catch { /* offline */ }
  },
  update(patch: Partial<AppearanceConfig>) {
    vault.patchConfig('appearance', patch as Record<string, unknown>);
    void this.apply();
  },
  setCssTheme(name: string) { this.update({ cssTheme: name }); },
  setScheme(theme: 'obsidian' | 'moonstone' | 'system') { this.update({ theme }); },
  toggleScheme() { this.update({ theme: this.scheme() === 'dark' ? 'moonstone' : 'obsidian' }); },
  toggleSnippet(name: string, on: boolean) {
    const cur = new Set(this.appearance().enabledCssSnippets ?? []);
    if (on) cur.add(name); else cur.delete(name);
    this.update({ enabledCssSnippets: [...cur] });
  },
  async installCommunity(repo: string, use = true) {
    await api.installTheme(repo);
    await this.refreshLists();
    const name = themeStore.getState().themes.find((t) => t.manifest.name && repo.toLowerCase().endsWith('/' + t.dir.toLowerCase()))?.dir
      ?? themeStore.getState().themes.find((t) => t.dir.toLowerCase() === repo.split('/')[1]?.toLowerCase())?.dir;
    cssCache.clear(); appliedThemeKey = '';
    if (use && name) this.setCssTheme(name); else await this.apply();
    return name;
  },
  async uploadTheme(name: string, file: File) {
    const manifest = new Blob([JSON.stringify({ name, version: '1.0.0', minAppVersion: '1.0.0', author: 'Uploaded' })], { type: 'application/json' });
    await api.uploadTheme(name, file, manifest);
    cssCache.delete(name); await this.refreshLists();
    if (this.appearance().cssTheme === name) { appliedThemeKey = ''; await this.apply(); }
  },
  async deleteTheme(name: string) {
    await api.deleteTheme(name); cssCache.delete(name);
    if (this.appearance().cssTheme === name) this.setCssTheme('');
    await this.refreshLists();
  },
  async communityList(): Promise<CommunityTheme[]> { return api.communityThemes(); },
};
