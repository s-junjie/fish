export interface PixabayPluginStrings {
  searchPlaceholder: string;
  searchAction: string;
  searching: string;
  noResults: string;
  inserted: string;
  filled: string;
  invalidKey: string;
  throttled: string;
  searchFailed: string;
  keyTitle: string;
  keyIntro: string;
  keyRisk: string;
  keyPlaceholder: string;
  keySave: string;
  keyClear: string;
  keySaved: string;
  keyCleared: string;
  keyLink: string;
  keySettings: string;
  keyBack: string;
}

const en: PixabayPluginStrings = {
  searchPlaceholder: "Search Pixabay photos...",
  searchAction: "Search",
  searching: "Searching Pixabay...",
  noResults: "No photos match your query",
  inserted: "Photo placed on canvas",
  filled: "Filled image into selected element",
  invalidKey: "Pixabay rejected this key — check it and try again",
  throttled: "Rate limit reached — wait a minute and try again",
  searchFailed: "Could not reach Pixabay",
  keyTitle: "Pixabay API key",
  keyIntro: "Pixabay needs a free API key. Yours stays in this browser and is never bundled with the plugin.",
  keyRisk:
    "Saved in localStorage only. Other plugins, and any local HTML file opened in this browser via file://, can read it. Pixabay also requires the key in the request URL, so it appears in network logs. Clear it here when you no longer need it.",
  keyPlaceholder: "Paste your Pixabay API key",
  keySave: "Save key",
  keyClear: "Clear key",
  keySaved: "API key saved",
  keyCleared: "API key cleared",
  keyLink: "Get a free API key",
  keySettings: "API key",
  keyBack: "Back"
};

export function getStrings(_locale: string = "en"): PixabayPluginStrings {
  return en;
}
