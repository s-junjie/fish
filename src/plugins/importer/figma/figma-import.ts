
import type { AssetRef, DesignElement, Page } from "../../../core/dsl/types";
import { bindStylesByValue } from "../../_shared/import-common/style-binding";
import { verifyImport, type Downgrade } from "../../_shared/import-common/import-verify";
import { buildFigmaPages, extractFigmaRoot, promoteFigmaInstances } from "./figma-document";
import { createFigmaTokens } from "./figma-tokens";
import { createFigmaStyles, type FigmaStyleIndex } from "./figma-styles";
import { buildFigmaPrototypeContext, resolveFigmaInteractions } from "./figma-prototype";
import type { NodeWalkState } from "./figma-node";
import { importedDesignSystem } from "../../_shared/import-common/imported-tokens";
import {
  collectFigmaImageRefs,
  emptyFigmaAssetStore,
  figmaAssetStoreFromBlobs,
  figmaAssetStoreFromUris,
  type FigmaAssetStore
} from "./figma-assets";
import {
  DEFAULT_MAX_ELEMENTS,
  type FigmaFileResponse,
  type FigmaGap,
  type FigmaImportOptions,
  type FigmaImportResult,
  type FigmaNode
} from "./figma-types";

export interface ImportFigmaFileOutcome extends FigmaImportResult {
  assets: AssetRef[];
  canvasCount: number;
}

export async function importFigmaFile(
  json: FigmaFileResponse | FigmaNode,
  options: FigmaImportOptions = {}
): Promise<ImportFigmaFileOutcome> {
  const maxElements = options.maxElements ?? DEFAULT_MAX_ELEMENTS;

  const images = await resolveImages(options, json);
  const declared = json as FigmaFileResponse;

  const tokens = createFigmaTokens(declared.variables, declared.variableCollections, { tokens: options.tokens });
  const styles = createFigmaStyles(declared.styles, tokens, {
    styles: options.styles,
    resolve: (ref) => images.idFor(ref)
  });

  const prototype = buildFigmaPrototypeContext(extractFigmaRoot(json));

  const state: NodeWalkState = {
    measured: new Map(),
    gaps: [],
    imageRefs: [],
    elementCount: 0,
    maxElements,
    usedIds: new Set(),
    images,
    tokens,
    styles,
    prototype
  };

  const built = buildFigmaPages(json, state, maxElements);
  if (built.pages.length === 0) throw new Error("That Figma file has no pages");

  resolveFigmaInteractions(state.prototype, state.gaps);

  const downgraded: Downgrade[] = [];
  let maxDelta = 0;
  let maxTextDelta = 0;
  let styleBindings = 0;

  for (const page of built.pages) {
    const verified = verifyImport(page.children, state.measured);
    page.children = verified.elements;
    downgraded.push(...verified.downgraded);
    maxDelta = Math.max(maxDelta, verified.maxDelta);
    maxTextDelta = Math.max(maxTextDelta, verified.maxTextDelta);
  }

  const promoted = promoteFigmaInstances(built.pages);

  const pages = promoted.map((page): Page => {
    const bound = bindStylesByValue(page.children, options.styles ?? []);
    styleBindings += bound.bound;
    return { ...page, children: bound.elements };
  });

  if (pages.every((page) => page.children.length === 0)) {
    throw new Error("That Figma file has no layers on any page");
  }

  return {
    pages,
    activePageIndex: 0,
    elements: pages[0].children,
    assets: images.assets,
    imageFills: images.uris,
    canvasCount: built.pages.length,
    ...(tokens.tokens.length + styles.styles.length > 0
      ? { tokens: importedDesignSystem(tokens.tokens, tokens.colorModes, styles.styles, tokens.numberModes) }
      : {}),
    report: {
      elementCount: state.elementCount,
      pageCount: pages.length,
      downgraded,
      unmapped: [
        ...aggregateGaps(state.gaps),
        ...styleGaps(styles),
        ...imageGaps(images)
      ],
      maxDelta: round2(maxDelta),
      maxTextDelta: round2(maxTextDelta),
      styleBindings,
      tokensCreated: tokens.tokens.length,
      tokenBindings: tokens.bound,
      stylesCreated: styles.styles.length,
      styleLinks: styles.links
    }
  };
}

function styleGaps(styles: FigmaStyleIndex): FigmaGap[] {
  return styles.unsupported.map((style) => ({
    id: style.id,
    name: style.name,
    property: `style:${style.styleType.toLowerCase()}`
  }));
}

async function resolveImages(options: FigmaImportOptions, json: FigmaFileResponse | FigmaNode): Promise<FigmaAssetStore> {
  if (options.imageBlobs) {
    return figmaAssetStoreFromBlobs(collectFigmaImageRefs(json), options.imageBlobs, (done, total) =>
      options.onProgress?.("images", done, total)
    );
  }
  if (options.imageFills) return figmaAssetStoreFromUris(collectFigmaImageRefs(json), options.imageFills);
  return emptyFigmaAssetStore();
}

function imageGaps(store: FigmaAssetStore): FigmaGap[] {
  const gaps: FigmaGap[] = [];

  if (store.skipped.length > 0) {
    gaps.push({
      id: "figma-images-skipped",
      name: "Image fills past the inline limit",
      property: "image:notInlined",
      count: store.skipped.length,
      value: `${store.skipped[0].reason}. Those layers keep their box and lose their paint.`
    });
  }

  if (store.failed.length > 0) {
    gaps.push({
      id: "figma-images-unresolved",
      name: "Image fills with no bytes",
      property: "image:unresolved",
      count: store.failed.length,
      value: store.failed[0].reason
    });
  }

  return gaps;
}

function aggregateGaps(gaps: FigmaGap[]): FigmaGap[] {
  const byProperty = new Map<string, { count: number; sample: FigmaGap }>();
  for (const g of gaps) {
    const existing = byProperty.get(g.property);
    if (existing) existing.count += 1;
    else byProperty.set(g.property, { count: 1, sample: g });
  }
  return [...byProperty.values()]
    .sort((a, b) => b.count - a.count)
    .map(({ count, sample }) => ({ ...sample, count }));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export type { DesignElement };