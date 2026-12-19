// @ts-check
// Every React part of the panel mounts through this createRoot: each root draws inside a boundary,
// so a part that throws while drawing shows a card saying so, with a way to reload the panel, where
// it left an empty area before (scout review 2026-12-11), and the crash goes to the usage log
// (onViewCrash, wired in sidepanel.js to logCrash).
// One part of the panel; sidepanel.js wires the parts together.
import { Component } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';

/** @typedef {(error: unknown, part: string) => void} ViewCrashReporter */

/** @type {ViewCrashReporter | null} */
let reporter = null;

/** @param {ViewCrashReporter | null} fn */
function onViewCrash(fn) {
  reporter = fn;
}

/**
 * @typedef {{ part: string, children?: import('react').ReactNode }} BoundaryProps
 * @typedef {{ error: unknown }} BoundaryState
 */

/** @extends {Component<BoundaryProps, BoundaryState>} */
class PanelBoundary extends Component {
  /** @param {BoundaryProps} props */
  constructor(props) {
    super(props);
    /** @type {BoundaryState} */
    this.state = { error: null };
  }

  /** @param {unknown} error */
  static getDerivedStateFromError(error) {
    return { error: error ?? new Error('unknown') };
  }

  /** @param {unknown} error */
  componentDidCatch(error) {
    try { reporter?.(error, this.props.part); } catch { /* reporting a crash must never crash */ }
  }

  /** @param {BoundaryProps} previous */
  componentDidUpdate(previous) {
    // The root drawn again with something new: try it.
    if (this.state.error && previous.children !== this.props.children) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="issue warn" role="alert" data-crashed={this.props.part}>
        <div className="issue-head">
          <span className="bang" aria-hidden="true">!</span>
          <div className="issue-text">
            <span className="issue-title">This part of the panel stopped working</span>
            <span>Reload the panel to bring it back.</span>
          </div>
        </div>
        <div className="issue-actions">
          <button type="button" onClick={() => globalThis.location?.reload()}>Reload panel</button>
        </div>
      </div>
    );
  }
}

/**
 * React's createRoot, with what it draws inside a PanelBoundary named for the element it draws in.
 * @param {Element} host
 */
function createRoot(host) {
  const root = createReactRoot(host);
  const part = host.id || host.className || host.tagName.toLowerCase();
  return {
    /** @param {import('react').ReactNode} node */
    render: (node) => root.render(<PanelBoundary part={part}>{node}</PanelBoundary>),
    unmount: () => root.unmount(),
  };
}

export { PanelBoundary, createRoot, onViewCrash };
