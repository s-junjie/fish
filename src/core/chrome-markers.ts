
export const LIVE_CHROME_SELECTOR =
  "[data-chrome-counter], [data-component-set-outline], [data-instance-placeholder]";

export const EXPORT_CHROME_SELECTOR =
  `[data-overlay='true'], [data-frame-title='true'], [data-hit='true'], ${LIVE_CHROME_SELECTOR}`;
