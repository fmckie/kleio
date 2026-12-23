import { Component, type ReactNode } from "react";

/** A picture the screen can do without: if it can't load or draw, `instead` shows and the rest goes on. */
export class Optional extends Component<
  { children: ReactNode; instead?: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    return this.state.failed ? (this.props.instead ?? null) : this.props.children;
  }
}
