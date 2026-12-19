import { useState } from 'react';
import { normalizeServerUrl, serverBase, setServerBase, testServer } from '../api/client';
import { Logo } from './Logo';

export function Logo_() { return <Logo size={72} />; }

/** First-run screen on Android (and the fallback when the saved server is unreachable) */
export function ConnectScreen({ error, onRetry, firstRun }: { error?: string | null; onRetry?: () => void; firstRun?: boolean }) {
  const [url, setUrl] = useState(serverBase());
  const [state, setState] = useState<{ kind: 'idle' | 'testing' | 'ok' | 'error'; msg?: string }>({ kind: 'idle' });
  const test = async () => {
    setState({ kind: 'testing' });
    const r = await testServer(url);
    setState(r.ok ? { kind: 'ok', msg: `Connected${r.version ? ' (server v' + r.version + ')' : ''} in ${r.ms} ms.` } : { kind: 'error', msg: r.error });
    return r.ok;
  };
  const connect = async () => {
    const n = normalizeServerUrl(url);
    if (!n) { setState({ kind: 'error', msg: 'Enter the address of your Keesidian server.' }); return; }
    if (await test()) { setServerBase(n); location.reload(); }
  };
  return (
    <div className="k-splash k-connect">
      <Logo size={84} />
      <div className="k-splash-title">Keesidian</div>
      {firstRun
        ? <div className="k-splash-sub">Connect to your Keesidian server to open your vault.</div>
        : <div className="k-splash-sub k-error">{error ?? 'Cannot reach the server.'}</div>}
      <form className="k-connect-form" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
        <label htmlFor="k-server">Server address</label>
        <input id="k-server" type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} placeholder="http://192.168.1.10:8787" value={url} onChange={(e) => { setUrl(e.target.value); setState({ kind: 'idle' }); }} autoFocus />
        {state.kind !== 'idle' && state.kind !== 'testing' && <div className={'k-test-result ' + (state.kind === 'ok' ? 'is-ok' : 'is-error')}>{state.msg}</div>}
        {state.kind === 'testing' && <div className="k-test-result">Testing connection…</div>}
        <div className="k-connect-buttons">
          <button type="button" onClick={() => void test()} disabled={state.kind === 'testing'}>Test connection</button>
          <button type="submit" className="mod-cta" disabled={state.kind === 'testing'}>Connect</button>
        </div>
        {!firstRun && onRetry && <button type="button" className="k-link-button" onClick={onRetry}>Retry current server</button>}
      </form>
    </div>
  );
}
export function LoadingSplash() {
  return (
    <div className="k-splash">
      <Logo size={84} />
      <div className="k-splash-title">Keesidian</div>
      <div className="k-spinner" />
    </div>
  );
}
