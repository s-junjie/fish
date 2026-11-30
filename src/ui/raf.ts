export function createRafCoalescer<T>(apply: (value: T) => void) {
  let pending: T | undefined;
  let frame = 0;

  const run = () => {
    frame = 0;
    if (pending === undefined) return;
    const value = pending;
    pending = undefined;
    apply(value);
  };

  return {
    push(value: T) {
      pending = value;
      if (frame === 0) frame = requestAnimationFrame(run);
    },
    flush() {
      if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      run();
    }
  };
}
