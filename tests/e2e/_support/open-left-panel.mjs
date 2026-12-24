export async function openLeftPanel(page) {
  await page.evaluate(() => {
    const btn = document.querySelector('[data-toggle-left-layers="true"]');
    if (btn && !document.querySelector('[data-ui-panel="left"]')) btn.click();
  });
  await page.waitForSelector('[data-ui-panel="left"]', { timeout: 5000 });
}
