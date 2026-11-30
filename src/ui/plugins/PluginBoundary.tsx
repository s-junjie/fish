import { Component, type ComponentChildren } from "preact";

interface Props {
  message: string;
  children: ComponentChildren;
}

export class PluginBoundary extends Component<Props, { error: string | null }> {
  state = { error: null as string | null };

  componentDidCatch(error: unknown) {
    this.setState({ error: error instanceof Error ? error.message : String(error) });
  }

  render() {
    if (this.state.error) {
      return (
        <div className="p-3 flex flex-col gap-1 font-sans">
          <div className="text-ui text-ink">{this.props.message}</div>
          <div className="text-micro text-ink-muted break-words">{this.state.error}</div>
        </div>
      );
    }
    return this.props.children;
  }
}
