const FULL_WIDTH =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua960-\ua97c\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6b\uff01-\uff60\uffe0-\uffe6\u{20000}-\u{323af}]/u;

const HALF_WIDTH_EM = 0.6;

const emOf = (ch: string): number => (FULL_WIDTH.test(ch) ? 1 : HALF_WIDTH_EM);

export function estimatedTextWidth(text: string, fontSize: number, letterSpacing = 0): number {
  let em = 0;
  let chars = 0;
  for (const ch of text) {
    em += emOf(ch);
    chars++;
  }
  return em * fontSize + chars * letterSpacing;
}

export function estimatedAdvances(
  text: string,
  fontSize: number,
  letterSpacing = 0
): { width: number; xs: number[] } {
  const xs: number[] = [];
  let pen = 0;
  for (const ch of text) {
    for (let unit = 0; unit < ch.length; unit++) xs.push(pen);
    pen += emOf(ch) * fontSize + letterSpacing;
  }
  return { width: pen, xs };
}
