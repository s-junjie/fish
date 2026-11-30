export async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch (err) {
    if (err?.code !== "ERR_MODULE_NOT_FOUND") throw err;
    console.error(
      `\nPlaywright is not installed here.\n\n` +
        `  npm install                                # the library (~18 MB)\n` +
        `  npx playwright install --only-shell chromium  # the headless shell (~195 MB)\n\n` +
        `The second command is separate because \`playwright\` ships no postinstall.\n` +
        `Already have Playwright browsers on this machine? They share one cache, so\n` +
        `skip it. Prefer not to install anything? Open the document with ?view=canvas\n` +
        `and use window.__fish directly — validate() / measure() / exportCanvasPng()\n` +
        `are the same loop.\n`
    );
    process.exit(2);
  }
}
