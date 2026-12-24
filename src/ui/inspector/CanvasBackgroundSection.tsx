import { DesignDocument, Paint } from "../../core/dsl/types";
import { getActivePage, pageBackgroundOf, updatePageCanvas } from "../../core/dsl/document-ops";
import { DEFAULT_CANVAS_BACKGROUND } from "../../core/dsl/defaults";
import { colorTokenColor } from "../../core/interactions/token-ops";
import { ColorField } from "../ColorField";
import { useSignalValue } from "../hooks/useSignalValue";
import { uiTheme } from "../workspace-state";
import { t } from "../../i18n";
import { Section } from "./SectionHeader";
import { ensureDocToken } from "./doc-token";

interface CanvasBackgroundSectionProps {
  doc: DesignDocument;
  setDoc: (updater: (d: DesignDocument) => DesignDocument) => void;
  docRef: { current: DesignDocument };
  onDragStart?: () => void;
  onDragEnd?: () => void;
}

export function CanvasBackgroundSection({
  doc,
  setDoc,
  docRef,
  onDragStart,
  onDragEnd
}: CanvasBackgroundSectionProps) {
  const theme = useSignalValue(uiTheme);
  const activePage = getActivePage(doc);
  const activeBg = pageBackgroundOf(activePage, doc);
  const usesDefault =
    !activeBg ||
    (activeBg.type === "solid" &&
      !activeBg.tokenId &&
      activeBg.color.toLowerCase() === DEFAULT_CANVAS_BACKGROUND.toLowerCase());
  const shownBg = usesDefault
    ? theme === "light"
      ? "#F5F5F7"
      : "#0E0F12"
    : activeBg?.type === "solid"
      ? activeBg.color
      : DEFAULT_CANVAS_BACKGROUND;

  return (
    <Section id="canvas-background" title={t("properties.background")} className="space-y-3">
      <ColorField
        panelTitle={t("properties.background")}
        value={shownBg}
        tokenId={activeBg?.type === "solid" ? activeBg.tokenId : undefined}
        doc={doc}
        onBindToken={(token) => {
          onDragStart?.();
          ensureDocToken(docRef, token);
          const color = colorTokenColor(token, docRef.current.activeTheme, docRef.current.tokens);
          const newBg: Paint = { type: "solid", color, tokenId: token.id };
          const curPage = getActivePage(docRef.current);
          const next = updatePageCanvas(docRef.current, curPage.id, { background: newBg });
          setDoc(() => next);
          onDragEnd?.();
        }}
        onDetachToken={() => {
          const curPage = getActivePage(docRef.current);
          const curBg = pageBackgroundOf(curPage, docRef.current);
          if (!curBg || curBg.type !== "solid" || !curBg.tokenId) return;
          onDragStart?.();
          const { tokenId: _tokenId, ...rest } = curBg;
          const next = updatePageCanvas(docRef.current, curPage.id, { background: rest });
          setDoc(() => next);
          onDragEnd?.();
        }}
        onGestureStart={onDragStart}
        onGestureEnd={onDragEnd}
        onChange={(col) => {
          onDragStart?.();
          const newBg: Paint = { type: "solid", color: col };
          const curPage = getActivePage(docRef.current);
          const next = updatePageCanvas(docRef.current, curPage.id, { background: newBg });
          setDoc(() => next);
        }}
        onCommit={() => {
          onDragEnd?.();
        }}
      />
    </Section>
  );
}
