import { useCallback, useMemo, useRef, useState } from "preact/hooks";
import { mergeRefs, useRefEffect } from "../hooks/lifecycle";
import type { DesignDocument, InstanceElement } from "../../core/dsl/types";
import { isLaidOut, relayoutDocumentTree } from "../../core/compile";
import { flattenElements } from "../../core/geometry/tree-ops";
import { mapElements } from "../../core/geometry/tree-edit";
import { findElementAtPoint } from "../../core/geometry/tree-hit";
import { hitTestScene } from "../../core/engine/hit-test";
import { canContainerScroll, clampScrollOffset, findScrollableContainersAtPoint, hasScrollableOverflow } from "../../core/geometry/scroll-bounds";
import { contentBounds } from "../../core/geometry/element-bounds";
import { formatZoomPercent, zoomStep } from "../../core/geometry/viewport";
import { presentationFrameIdOf, presentationFrames } from "../../core/presentation/frames";
import { staticExportUrlOf } from "../../core/dsl/interactions";
import { interactionListAt } from "../../core/prototype/session";
import { t } from "../../i18n";
import { useElementSize } from "../hooks/useElementSize";
import { openLinkInNewTab } from "../link-activation";
import { PresentOverlay } from "../present/PresentOverlay";
import { PRESENT_VOID_BG } from "../present/presentChrome";
import { usePresentation } from "../present/usePresentation";
import { isBrowserReservedKey, presentKey } from "../present/presentKeys";
import { ViewerChrome } from "./ViewerChrome";
import { ViewerStage } from "./ViewerStage";
import { useViewerGestures } from "./useViewerGestures";
import {
  boardBounds,
  cameraViewportBox,
  clampCameraPan,
  fitCamera,
  zoomCameraAt,
  type ViewerCamera
} from "./viewer-camera";
import { editorHref } from "./viewer-mode";

export interface ViewerShellProps {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  readOnly?: boolean;
  presentation?: boolean;
}

const DOUBLE_TAP_READ_ZOOM = 1;

const EMPTY_SCROLLS: Record<string, { x: number; y: number }> = {};

export function ViewerShell({ doc, docRef, readOnly = false, presentation = false }: ViewerShellProps) {
  const pages = doc.pages;
  const [pageIndex, setPageIndex] = useState(() => {
    const index = pages.findIndex((p) => p.id === doc.activePageId);
    return index >= 0 ? index : 0;
  });
  const page = pages[Math.min(pageIndex, pages.length - 1)] ?? pages[0];

  const elements = useMemo(() => {
    if (!page) return [];
    return isLaidOut(page.children) ? page.children : relayoutDocumentTree(page.children);
  }, [page]);
  const [scrollsAt, setScrollsAt] = useState<{
    page: number;
    map: Record<string, { x: number; y: number }>;
  }>({ page: pageIndex, map: {} });
  const containerScrolls = scrollsAt.page === pageIndex ? scrollsAt.map : EMPTY_SCROLLS;
  const setContainerScrolls = (
    updater: (current: Record<string, { x: number; y: number }>) => Record<string, { x: number; y: number }>
  ) => setScrollsAt({ page: pageIndex, map: updater(containerScrolls) });

  const displayElements = useMemo(() => {
    if (Object.keys(containerScrolls).length === 0) return elements;
    return mapElements(elements, (el) => {
      const s = containerScrolls[el.id];
      return s ? { ...el, scrollX: s.x, scrollY: s.y } : el;
    });
  }, [elements, containerScrolls]);
  const allElements = useMemo(() => flattenElements(displayElements), [displayElements]);
  const board = useMemo(() => boardBounds(page?.canvas, contentBounds(elements)), [page, elements]);

  const hostRef = useRef<HTMLDivElement>(null);
  const [size, sizeHost] = useElementSize<HTMLDivElement>();
  const stageHost = useRefEffect<HTMLDivElement>((el) => {
    hostRef.current = el;
    sizeHost(el);
    gestureHost(el);
    return () => {
      if (hostRef.current === el) hostRef.current = null;
      sizeHost(null);
      gestureHost(null);
    };
  });
  const fittedKey =
    !page || size.width <= 0 || size.height <= 0
      ? null
      : `${page.id}:${board.width}x${board.height}:${size.width > size.height ? "landscape" : "portrait"}`;
  const [cameraAt, setCameraAt] = useState<{ key: string | null; camera: ViewerCamera } | null>(null);
  const camera = clampCameraPan(
    cameraAt && cameraAt.key === fittedKey ? cameraAt.camera : fitCamera(board, size),
    board,
    size
  );
  const setCamera = (
    next: ViewerCamera | ((current: ViewerCamera) => ViewerCamera)
  ) => setCameraAt({ key: fittedKey, camera: typeof next === "function" ? next(camera) : next });
  const [panning, setPanning] = useState(false);

  const goToPage = useCallback(
    (index: number) => setPageIndex(Math.min(Math.max(index, 0), pages.length - 1)),
    [pages.length]
  );

  const presentPage = useMemo(
    () => (page ? { ...page, children: elements } : undefined),
    [page, elements]
  );
  const handlePresentPageChange = useCallback(
    (pageId: string) => {
      const index = pages.findIndex((p) => p.id === pageId);
      if (index >= 0) goToPage(index);
    },
    [pages, goToPage]
  );
  const present = usePresentation(doc, null, () => {}, presentPage, handlePresentPageChange, {
    canExit: !presentation
  });

  const canPresent = useMemo(
    () => (presentPage ? presentationFrames(doc, presentPage).length > 0 : false),
    [doc, presentPage]
  );

  const startPresent = useCallback(() => present.start(), [present]);

  const presentedOnMountRef = useRef(false);
  const autoplayHost = useRefEffect<HTMLDivElement>(() => {
    if (!presentation || presentedOnMountRef.current) return;
    presentedOnMountRef.current = true;
    startPresent();
  });

  const presentRef = useRef(present);
  presentRef.current = present;

  const presentKeysRef = useRef(present.keys);
  presentKeysRef.current = present.keys;
  const deckKeysHost = useRefEffect<HTMLDivElement>(() => {
    if (!present.active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || (event as any).keyCode === 229) return;
      if (isBrowserReservedKey(event)) return;
      if (presentKey(event, presentKeysRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [present.active]);

  const fit = useCallback(() => setCameraAt({ key: fittedKey, camera: fitCamera(board, size) }), [board, size, fittedKey]);

  const viewerSceneRef = useRef<import("../../core/engine/scene-graph").RenderScene | null>(null);

  const handleTap = useCallback(
    (clientX: number, clientY: number) => {
      const target = document.elementFromPoint(clientX, clientY);
      let list = interactionListAt(target);
      let elementId = (target as Element | null)?.closest("[data-element-id]")?.getAttribute("data-element-id") ?? null;
      if (!list && viewerSceneRef.current && hostRef.current) {
        const rect = hostRef.current.getBoundingClientRect();
        const wx = (clientX - rect.left - camera.pan.x) / Math.max(1e-4, camera.zoom);
        const wy = (clientY - rect.top - camera.pan.y) / Math.max(1e-4, camera.zoom);
        const scene = viewerSceneRef.current;
        let hit = hitTestScene(scene, wx, wy, { zoom: camera.zoom });
        while (hit) {
          const ints = (hit.el as { interactions?: import("../../core/dsl/types").Interaction[] }).interactions;
          if (ints && ints.length > 0) {
            list = ints;
            elementId = hit.id;
            break;
          }
          hit = hit.parentIndex >= 0 ? scene.nodes[hit.parentIndex] : null;
        }
      }
      if (!list) return false;
      const directUrl = staticExportUrlOf(list);
      if (directUrl) return openLinkInNewTab(directUrl);
      const slides = page ? presentationFrames(doc, page) : [];
      const hostFrameId = presentationFrameIdOf(slides, doc, elementId) ?? slides[0]?.id ?? null;
      if (!hostFrameId) return false;
      return presentRef.current.startAt(hostFrameId, list);
    },
    [doc, page, camera]
  );

  const handleDoubleTap = useCallback(
    (clientX: number, clientY: number) => {
      const rect = hostRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      setCamera((current) => {
        if (current.zoom < DOUBLE_TAP_READ_ZOOM) {
          return zoomCameraAt(current, x, y, DOUBLE_TAP_READ_ZOOM / current.zoom);
        }
        return fitCamera(board, size);
      });
    },
    [board, size.width, size.height]
  );

  const handleWheel = useCallback(
    (e: WheelEvent) => {
      const host = hostRef.current;
      if (!host) return false;
      const rect = host.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const worldX = (mouseX - camera.pan.x) / camera.zoom;
      const worldY = (mouseY - camera.pan.y) / camera.zoom;

      const hit = findElementAtPoint(displayElements, worldX, worldY, { includeLocked: true });
      if (hit && hit.type === "html") {
        const iframe = host.querySelector<HTMLIFrameElement>(`iframe[data-html-embed-id="${hit.id}"]`);
        if (iframe && iframe.contentWindow) {
          try {
            iframe.contentWindow.scrollBy({ left: e.deltaX, top: e.deltaY, behavior: "auto" });
          } catch {}
          return true;
        }
      }

      const candidates = findScrollableContainersAtPoint(displayElements, worldX, worldY, doc);
      if (candidates.length > 0) {
        for (const cand of candidates) {
          const curX = containerScrolls[cand.id]?.x ?? cand.scrollX ?? 0;
          const curY = containerScrolls[cand.id]?.y ?? cand.scrollY ?? 0;
          const candWithScroll = { ...cand, scrollX: curX, scrollY: curY };
          if (canContainerScroll(candWithScroll, e.deltaX, e.deltaY, doc)) {
            const { scrollX: nextX, scrollY: nextY } = clampScrollOffset(
              candWithScroll as any,
              curX + e.deltaX,
              curY + e.deltaY,
              undefined,
              doc
            );
            if (nextX !== curX || nextY !== curY) {
              setContainerScrolls((prev) => ({
                ...prev,
                [cand.id]: { x: nextX, y: nextY }
              }));
              return true;
            }
          }
        }
        const hasOverflow = candidates.some((cand) => hasScrollableOverflow(cand, doc));
        if (hasOverflow) {
          return true;
        }
      }
      return false;
    },
    [camera, displayElements, containerScrolls, doc]
  );


  const zoomByStep = useCallback(
    (direction: 1 | -1) => {
      setCamera((current) =>
        zoomCameraAt(current, size.width / 2, size.height / 2, zoomStep(current.zoom, direction) / current.zoom)
      );
    },
    [size.width, size.height]
  );

  const gestureHost = useViewerGestures({
    hostRef,
    camera,
    size,
    bounds: board,
    onChange: setCamera,
    onTap: handleTap,
    onDoubleTap: handleDoubleTap,
    onPanChange: setPanning,
    onWheel: handleWheel
  });
  const viewportBox = useMemo(() => cameraViewportBox(camera, size), [camera, size.width, size.height]);

  if (!page) return null;

  return (
    <div
      ref={mergeRefs(deckKeysHost, autoplayHost)}
      style={presentation ? { backgroundColor: PRESENT_VOID_BG } : undefined}
      className={`fixed inset-0 overflow-hidden select-none ${presentation ? "" : "bg-paper"}`}
    >
      <ViewerStage
        hostRef={stageHost}
        page={page}
        elements={displayElements}
        allElements={allElements}
        docRef={docRef}
        camera={camera}
        viewportBox={viewportBox}
        panning={panning}
        suspended={present.active}
        onSceneReady={(scene) => {
          viewerSceneRef.current = scene;
        }}
      />
      <ViewerChrome
        docName={doc.name || t("titlebar.untitled")}
        pages={pages}
        pageIndex={pageIndex}
        zoomLabel={formatZoomPercent(camera.zoom)}
        editorHref={readOnly ? null : editorHref(window.location.search, window.location.href)}
        readOnly={readOnly}
        canPresent={canPresent}
        onSelectPage={goToPage}
        onZoomIn={() => zoomByStep(1)}
        onZoomOut={() => zoomByStep(-1)}
        onFit={fit}
        onPresent={startPresent}
      />

      {present.active && (
        <PresentOverlay
          frame={present.frame}
          index={present.index}
          total={present.total}
          canPrev={present.canPrev}
          canNext={present.canNext}
          transition={present.transition}
          page={present.page}
          pages={present.pages}
          overlays={present.overlays}
          overlayTransition={present.overlayTransition}
          instanceVariants={present.instanceVariants}
          variantTransitions={present.variantTransitions}
          docRef={docRef}
          canExit={!presentation}
          onExit={present.exit}
          onNext={present.keys.next}
          onPrev={present.keys.prev}
          onJumpToFrame={present.jumpToFrame}
          onOpenOverlay={present.openOverlay}
          onSwapOverlay={present.swapOverlay}
          onCloseOverlay={present.closeOverlay}
          onChangeTo={present.changeTo}
          onBack={present.back}
          onSelectPage={present.selectPage}
        />
      )}
    </div>
  );
}
