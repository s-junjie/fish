import { createContext } from "preact";
import { useContext } from "preact/hooks";
import { DesignElement } from "../../core/dsl/types";

export type MutateSelected = (
  updater: (el: DesignElement) => DesignElement,
  discrete?: boolean
) => void;

const outsideProvider = (): never => {
  throw new Error("[fish] useMutate() called outside the editor's mutate provider");
};

export const MutateContext = createContext<MutateSelected>(outsideProvider);

export function useMutate(): MutateSelected {
  return useContext(MutateContext);
}
