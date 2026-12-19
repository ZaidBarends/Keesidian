import { Component, type ReactNode } from 'react';

interface P { children: ReactNode; label?: string; resetKey?: unknown }
interface S { error: Error | null; key?: unknown }
/** Isolates a crashing view so the rest of the workspace keeps working. */
export class ErrorBoundary extends Component<P, S> {
  state: S = { error: null, key: this.props.resetKey };
  static getDerivedStateFromError(error: Error): Partial<S> { return { error }; }
  static getDerivedStateFromProps(p: P, s: S): Partial<S> | null { return p.resetKey !== s.key ? { error: null, key: p.resetKey } : null; }
  componentDidCatch(error: Error) { console.error('[keesidian] view crashed', this.props.label, error); }
  render() {
    if (this.state.error) {
      return (
        <div className="k-view-error">
          <div className="k-view-error-title">{this.props.label ?? 'This view'} failed to load</div>
          <div className="k-view-error-msg">{this.state.error.message}</div>
          <button onClick={() => this.setState({ error: null })}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}
