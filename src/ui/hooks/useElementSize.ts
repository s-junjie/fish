import { useRef, useState } from "preact/hooks";
import { useRefEffect } from "./lifecycle";

export function useElementSize<T extends HTMLElement = HTMLElement>(): [
  { width: number; height: number },
  (el: T | null) => void
] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const host = useRefEffect<T>((el) => {
    const apply = () => {
      const rect = el.getBoundingClientRect();
      setSize((prev) =>
        prev.width === rect.width && prev.height === rect.height
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  });
  return [size, host];
}
