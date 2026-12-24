export async function clickLayerAction(page, selector) {
  const id = selector.match(/data-layer-(?:eye|lock)="([^"]+)"/)?.[1];
  if (id) await page.hover(`[data-layer-row="${id}"]`);
  await page.click(selector);
}
