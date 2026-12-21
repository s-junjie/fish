import "./style.css";
import "./core/plugins/install-host-bridge";
import { render, type ComponentType } from "preact";
import { capturePristine, registerPreviewGenerator, registerPreviewPrimer } from "./core/data-bridge";
import { preferStoredUris } from "./core/assets/render-uri";
import { removeCoverFromDom } from "./core/cover-block";
import { hydratePlugins } from "./core/plugins/store";
import { filePolicyFromShell, PRESENTATION_POLICY } from "./core/persistence/file-policy";
import { APP_VERSION } from "./core/version";
import { renderThumbnailPreviewHtml } from "./ui/thumbnail-preview";
import { ensureThumbnailSnapshot } from "./ui/thumbnail-snapshot";
import { currentViewMode } from "./ui/viewer/viewer-mode";
import { CanvasOnlyRoot } from "./ui/canvas/CanvasOnlyRoot";
import { ViewerRoot } from "./ui/viewer/ViewerRoot";
import { applyInitialWorkspaceTheme } from "./ui/workspace-state";
import { EditorRoot } from "./ui/EditorRoot";

applyInitialWorkspaceTheme();
registerPreviewGenerator(renderThumbnailPreviewHtml);
registerPreviewPrimer(ensureThumbnailSnapshot);
removeCoverFromDom();
capturePristine();
void hydratePlugins();
console.info(`FISH runtime v${APP_VERSION}`);

const policy = filePolicyFromShell();
const readOnly = policy !== null;
const presentation = policy === PRESENTATION_POLICY;
const mode = currentViewMode(readOnly);
if (mode === "canvas") preferStoredUris();
const Root: ComponentType<{ readOnly: boolean; presentation: boolean }> =
  mode === "canvas" ? CanvasOnlyRoot : mode === "viewer" ? ViewerRoot : EditorRoot;

render(<Root readOnly={readOnly} presentation={presentation} />, document.getElementById("app")!);
