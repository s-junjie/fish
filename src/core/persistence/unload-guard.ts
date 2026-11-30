import type { DesignDocument } from "../dsl/types";

export interface UnloadState {
  saved: DesignDocument;
  current: DesignDocument;
  owed: boolean;
}

export function shouldWarnBeforeUnload(state: UnloadState): boolean {
  return state.owed || state.saved !== state.current;
}
