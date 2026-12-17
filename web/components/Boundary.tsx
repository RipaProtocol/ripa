"use client";
// Wraps every section that shows engine or chain data: one part failing never takes the page down.
import { Component, type ReactNode } from "react";

export class Boundary extends Component<{ children: ReactNode; label?: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) return <div className="empty"><p>{this.props.label ?? "This part"} could not be shown just now. The rest of the page is unaffected.</p></div>;
    return this.props.children;
  }
}
