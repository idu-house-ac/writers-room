import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Keeps a fault in one part of the page from leaving the whole window empty. */
export class ErrorBoundary extends Component<{ children: ReactNode; text: string }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page">
        <div className="notice notice-error" role="alert">
          {this.props.text}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn btn-primary" onClick={() => this.setState({ failed: false })}>
            Try again
          </button>
          <button className="btn" onClick={() => location.reload()}>
            Reload the page
          </button>
        </div>
      </main>
    );
  }
}
