export async function fontsSettled(timeoutMs = 3000): Promise<boolean> {
  if (typeof document === "undefined" || !document.fonts) return false;
  const settled = document.fonts.ready.then(() => true);
  const timedOut = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs));
  try {
    return await Promise.race([settled, timedOut]);
  } catch {
    return false;
  }
}
