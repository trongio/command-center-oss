import { Component, type ErrorInfo, type ReactNode } from "react";

/**
 * The last line of defence: if rendering throws, the page says so and offers a reload instead
 * of going blank. Sessions keep running on the PC either way.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Command Center stopped drawing", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-dvh place-items-center bg-bg px-6 text-fg" role="alert">
        <div className="flex max-w-md flex-col items-start gap-4">
          <h1 className="text-2xl font-semibold tracking-[-0.02em]">Something went wrong on this page</h1>
          <p className="text-muted">Your sessions are fine: they keep running on the PC. Reload to get the page back.</p>
          <button onClick={() => location.reload()} className="inline-flex min-h-12 items-center rounded-xl bg-accent px-5 text-base font-medium text-accent-ink hover:brightness-110">
            Reload
          </button>
          <pre className="max-h-32 w-full overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-2 p-3 font-mono text-xs text-muted">{String(this.state.error.message || this.state.error)}</pre>
        </div>
      </div>
    );
  }
}
