export function scopedDefId(prefix: string, id: string): string {
  return prefix ? `${prefix}${id}` : id;
}

export function scopedDefUrl(prefix: string, id: string): string {
  return `url(#${scopedDefId(prefix, id)})`;
}
