export interface EditorCommandSpec {
  run: (arg?: any) => void;
  enabled?: () => boolean;
}

const registry = new Map<string, EditorCommandSpec>();

import { useHostLifecycle, useLiveRef } from "../hooks/lifecycle";

export function useEditorCommandSpecs(build: () => [string, EditorCommandSpec][]): void {
  const latest = useLiveRef(build);
  useHostLifecycle(() => {
    const names = latest.current().map(([name]) => name);
    const offs = names.map((name) =>
      registerEditorCommand(name, {
        run: (arg) => {
          latest.current().find(([id]) => id === name)?.[1].run(arg);
        },
        enabled: () => {
          const spec = latest.current().find(([id]) => id === name)?.[1];
          return spec?.enabled ? spec.enabled() : true;
        }
      })
    );
    return () => {
      for (const off of offs) off();
    };
  });
}

export function registerEditorCommand(id: string, spec: EditorCommandSpec): () => void {
  registry.set(id, spec);
  return () => {
    if (registry.get(id) === spec) registry.delete(id);
  };
}

export function runEditorCommand(id: string, arg?: any): boolean {
  const spec = registry.get(id);
  if (!spec) return false;
  if (spec.enabled && !spec.enabled()) return false;
  spec.run(arg);
  return true;
}

export function editorCommandEnabled(id: string): boolean {
  const spec = registry.get(id);
  if (!spec) return false;
  return spec.enabled ? spec.enabled() : true;
}
