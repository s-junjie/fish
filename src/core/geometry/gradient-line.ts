export function linearGradientLineLength(width: number, height: number, angle: number): number {
  const rad = (angle * Math.PI) / 180;
  return Math.abs(width * Math.sin(rad)) + Math.abs(height * Math.cos(rad));
}
