export interface TabMessage {
  kind: "hello" | "alive";
  fileId: string;
  tabId: string;
  visible: boolean;
}

export interface TabChannel {
  post(msg: TabMessage): void;
  subscribe(cb: (msg: TabMessage) => void): () => void;
  close(): void;
}

export interface TabCoordinatorOptions {
  fileId: string;
  tabId: string;
  onSuperseded: (byTabId: string) => void;
  onRegained: () => void;
  aliveMs?: number;
  timeoutMs?: number;
  visible?: boolean;
}

interface Peer {
  seenAt: number;
  visible: boolean;
}

export class TabCoordinator {
  private readonly aliveMs: number;
  private readonly timeoutMs: number;
  private peers = new Map<string, Peer>();
  private unsubscribe: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private superseded = false;
  private visible: boolean;

  constructor(
    private channel: TabChannel,
    private opts: TabCoordinatorOptions,
    private now: () => number = () => Date.now()
  ) {
    this.aliveMs = opts.aliveMs ?? 4000;
    this.timeoutMs = opts.timeoutMs ?? this.aliveMs * 3;
    this.visible = opts.visible ?? true;
  }

  isSuperseded(): boolean {
    return this.superseded;
  }

  setVisibility(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.reevaluate();
    this.announce("alive");
  }

  setFileId(fileId: string): void {
    if (this.opts.fileId === fileId) return;
    const wasSuperseded = this.superseded;
    this.opts.fileId = fileId;
    this.peers.clear();
    this.superseded = false;
    this.announce("hello");
    if (wasSuperseded) this.opts.onRegained();
  }

  start(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.channel.subscribe((msg) => this.receive(msg));
    this.announce("hello");
    this.timer = setInterval(() => this.tick(), this.aliveMs);
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.channel.close();
  }

  private announce(kind: TabMessage["kind"]): void {
    this.channel.post({
      kind,
      fileId: this.opts.fileId,
      tabId: this.opts.tabId,
      visible: this.visible
    });
  }

  private leaderId(): string {
    const cutoff = this.now() - this.timeoutMs;
    const candidates: { id: string; visible: boolean }[] = [
      { id: this.opts.tabId, visible: this.visible }
    ];
    for (const [id, peer] of this.peers) {
      if (peer.seenAt >= cutoff) candidates.push({ id, visible: peer.visible });
    }
    const onScreen = candidates.filter((c) => c.visible);
    const pool = onScreen.length > 0 ? onScreen : candidates;
    let leader = pool[0];
    for (const c of pool) if (c.id < leader.id) leader = c;
    return leader.id;
  }

  private reevaluate(): void {
    const leader = this.leaderId();
    if (leader === this.opts.tabId) {
      if (!this.superseded) return;
      this.superseded = false;
      this.opts.onRegained();
      return;
    }
    if (this.superseded) return;
    this.superseded = true;
    this.opts.onSuperseded(leader);
  }

  private receive(msg: TabMessage): void {
    if (msg.fileId !== this.opts.fileId) return;
    if (msg.tabId === this.opts.tabId) return;
    this.peers.set(msg.tabId, { seenAt: this.now(), visible: msg.visible !== false });
    if (msg.kind === "hello") this.announce("alive");
    this.reevaluate();
  }

  private tick(): void {
    const cutoff = this.now() - this.timeoutMs;
    for (const [id, peer] of this.peers) {
      if (peer.seenAt < cutoff) this.peers.delete(id);
    }
    this.reevaluate();
    this.announce("alive");
  }
}

export function createBroadcastTabChannel(name = "fish-tabs"): TabChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  const channel = new BroadcastChannel(name);
  return {
    post: (msg) => channel.postMessage(msg),
    subscribe: (cb) => {
      const handler = (e: MessageEvent) => cb(e.data as TabMessage);
      channel.addEventListener("message", handler);
      return () => channel.removeEventListener("message", handler);
    },
    close: () => channel.close()
  };
}
