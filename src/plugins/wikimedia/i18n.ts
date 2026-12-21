export interface WikimediaPluginStrings {
  searchPlaceholder: string;
  noResults: string;
  searching: string;
  inserted: string;
  filled: string;
  searchAction: string;
  searchFailed: string;
  throttled: string;
}

const en: WikimediaPluginStrings = {
  searchPlaceholder: "Search Commons photos (e.g. architecture, nature)...",
  noResults: "No photos match your query",
  searching: "Searching Wikimedia Commons...",
  inserted: "Photo placed on canvas",
  filled: "Filled image into selected element",
  searchAction: "Search",
  searchFailed: "Could not reach Wikimedia Commons",
  throttled: "Too many requests — wait a moment and try again"
};

export function getStrings(_locale: string = "en"): WikimediaPluginStrings {
  return en;
}
