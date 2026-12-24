export interface OpRename {
  opIndex: number;
  op?: string;
  elementId?: string;
  from: string;
  to: string;
}

export interface RenameOpsResult {
  ops: unknown[];
  renamed: OpRename[];
}

const RENAME_RULES: ReadonlyArray<{ from: string; to: string; layout: boolean }> = [
  { from: "align", to: "align-items", layout: true },
  { from: "justify", to: "justify-content", layout: true },
  { from: "fill", to: "fills", layout: false },
  { from: "stroke", to: "strokes", layout: false }
];

interface PendingRename {
  from: string;
  to: string;
  elementId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasLayout(record: Record<string, unknown>): boolean {
  return record.display === "flex" || record.display === "grid";
}

function renameProps(
  record: Record<string, unknown>
): { value: Record<string, unknown>; renames: Array<{ from: string; to: string }> } {
  let next: Record<string, unknown> | null = null;
  const renames: Array<{ from: string; to: string }> = [];
  for (const rule of RENAME_RULES) {
    if (!(rule.from in record)) continue;
    const value = record[rule.from];
    let to = rule.to;
    if (rule.from === "stroke" && typeof value === "string") to = "border";
    if (rule.from === "fill" && typeof value === "string") to = "background";
    if (to in record) continue;
    if (rule.layout && !hasLayout(record)) continue;
    next ??= { ...record };
    next[to] = value;
    delete next[rule.from];
    renames.push({ from: rule.from, to });
  }
  return { value: next ?? record, renames };
}

function renameElement(node: unknown, renames: PendingRename[]): unknown {
  if (!isRecord(node)) return node;
  const own = renameProps(node);
  const elementId = typeof node.id === "string" && node.id ? node.id : undefined;
  for (const rename of own.renames) {
    renames.push({ ...rename, ...(elementId ? { elementId } : {}) });
  }
  let children: unknown[] | null = null;
  const rawChildren = node.children;
  if (Array.isArray(rawChildren)) {
    const nextChildren = rawChildren.map((child) => renameElement(child, renames));
    if (nextChildren.some((child, index) => child !== rawChildren[index])) children = nextChildren;
  }
  if (own.value === node && !children) return node;
  const base = own.value === node ? node : own.value;
  return children ? { ...base, children } : base;
}

export function applyKnownRenames(ops: readonly unknown[]): RenameOpsResult {
  const renamed: OpRename[] = [];
  let changed = false;
  const nextOps = ops.map((rawOp, opIndex) => {
    if (!isRecord(rawOp)) return rawOp;
    const op = typeof rawOp.op === "string" ? rawOp.op : undefined;
    let nextOp: Record<string, unknown> | null = null;
    const edit = () => (nextOp ??= { ...rawOp });
    const pending: PendingRename[] = [];

    if ((op === "insert" || op === "replace") && isRecord(rawOp.element)) {
      const element = renameElement(rawOp.element, pending);
      if (element !== rawOp.element) edit().element = element;
    }
    if ((op === "patch" || op === "batch-patch") && isRecord(rawOp.props)) {
      const props = renameProps(rawOp.props);
      if (props.value !== rawOp.props) {
        edit().props = props.value;
        const targetId = typeof rawOp.targetId === "string" ? rawOp.targetId : undefined;
        for (const rename of props.renames) {
          pending.push({ ...rename, ...(targetId ? { elementId: targetId } : {}) });
        }
      }
    }
    if (pending.length === 0) return rawOp;
    for (const rename of pending) {
      renamed.push({
        opIndex,
        ...(op ? { op } : {}),
        ...(rename.elementId ? { elementId: rename.elementId } : {}),
        from: rename.from,
        to: rename.to
      });
    }
    changed = true;
    return nextOp;
  });
  return { ops: changed ? nextOps : [...ops], renamed };
}
