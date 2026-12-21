import { useMemo, useRef, useState } from "preact/hooks";
import { useRefEffect } from "../hooks/lifecycle";
import { toTokenMap } from "../../core/dsl/token-value";
import type { ColorToken, DesignDocument } from "../../core/dsl/types";
import {
  addTokenToDoc,
  removeTokenFromDoc,
  updateTokenInDoc
} from "../../core/interactions/style-ops";
import {
  colorTokenColor,
  colorTokensOf,
  createColorToken,
  mergeTokenOrder,
  reorderColorTokens
} from "../../core/interactions/token-ops";
import {
  getActiveTheme,
  getDocumentModes,
  updateColorTokenWithModes
} from "../../core/interactions/mode-ops";
import { t } from "../../i18n";
import { TokenList } from "./TokenList";
import { renderColorTokenPreview } from "./StylePreview";
import { TokenEditorPanel, TokenEditorDraft } from "./TokenEditorPanel";
import { colorModeLabels } from "./mode-labels";

interface ColorTokenListProps {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  setDoc: (updater: (doc: DesignDocument) => DesignDocument) => void;
  commitSnapshot: (newDoc: DesignDocument) => void;
}

export function ColorTokenList({ doc, docRef, setDoc, commitSnapshot }: ColorTokenListProps) {
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const editorAnchorRef = useRef<HTMLElement | null>(null);
  const previewBaseRef = useRef<DesignDocument | null>(null);
  const tokens = colorTokensOf(doc.tokens);
  const editingToken = editingId && editingId !== "new"
    ? tokens.find((style) => style.id === editingId) ?? null
    : null;

  const applyPreview = (nextToken: ColorToken) => {
    const base = previewBaseRef.current ?? docRef.current;
    previewBaseRef.current = base;
    setDoc(() => updateTokenInDoc(base, nextToken));
  };

  const discardPreview = (): DesignDocument => {
    const base = previewBaseRef.current;
    previewBaseRef.current = null;
    if (!base) return docRef.current;
    setDoc(() => base);
    return base;
  };

  const previewCleanupRef = useRefEffect<HTMLDivElement>(
    () => () => {
      const base = previewBaseRef.current;
      previewBaseRef.current = null;
      if (base) setDoc(() => base);
    },
    [setDoc]
  );

  const handleReorder = (fromRow: number, insertBeforeRow: number) => {
    const current = colorTokensOf(docRef.current.tokens);
    const next = reorderColorTokens(current, fromRow, insertBeforeRow);
    if (next.length === current.length && next.every((t, i) => t.id === current[i].id)) return;
    commitSnapshot({ ...docRef.current, tokens: mergeTokenOrder(docRef.current.tokens ?? [], next) });
  };

  const activeTheme = getActiveTheme(doc);
  const modes = getDocumentModes(doc);
  const tokenMap = useMemo(() => toTokenMap(doc.tokens), [doc.tokens]);

  const save = (draft: TokenEditorDraft) => {
    const current = discardPreview();
    const baseModeId = getDocumentModes(current)[0]?.id;
    const modeOverrides = draft.modes ?? draft.darkColor;
    if (editingId === "new") {
      const created = createColorToken(draft.name, draft.color, draft.description);
      const withModes = updateColorTokenWithModes(
        created,
        draft.name,
        draft.color,
        modeOverrides,
        draft.description,
        undefined,
        baseModeId
      );
      commitSnapshot(addTokenToDoc(current, withModes));
    } else if (editingToken) {
      const latest = (current.tokens ?? []).find(
        (entry): entry is ColorToken => entry.type === "color" && entry.id === editingToken.id
      );
      if (latest) {
        const updated = updateColorTokenWithModes(
          latest,
          draft.name,
          draft.color,
          modeOverrides,
          draft.description,
          undefined,
          baseModeId
        );
        commitSnapshot(updateTokenInDoc(current, updated));
      }
    }
    setEditingId(null);
  };

  const openEditor = (id: string | "new", anchor: HTMLElement) => {
    editorAnchorRef.current = anchor;
    setEditingId(id);
  };

  const closeEditor = () => {
    discardPreview();
    setEditingId(null);
  };

  return (
    <TokenList
      rootRef={previewCleanupRef}
      tokens={tokens}
      row={(token) => ({
        id: token.id,
        name: token.name,
        subtitle: colorModeLabels(token, modes, tokenMap).join(", "),
        preview: renderColorTokenPreview(token, activeTheme, undefined, tokenMap),
        ghostSwatch: colorTokenColor(token, activeTheme, tokenMap),
        ghostLabel: token.name
      })}
      rootAttr={{ "data-color-tokens": "1" }}
      sectionId="color-tokens"
      sectionTitle={t("tokens.title")}
      createTitle={t("tokens.createAction")}
      createAttr={{ "data-token-new": "1" }}
      listAttr={{ "data-token-list": "1" }}
      rowAttr="data-token-row"
      dropTestId="token-drop-indicator"
      editTitle={t("tokens.editAction")}
      deleteTitle={t("tokens.deleteAction")}
      onReorder={handleReorder}
      onDelete={(token) => commitSnapshot(removeTokenFromDoc(docRef.current, token.id))}
      onOpen={openEditor}
      onNew={(anchor) => openEditor("new", anchor)}
      editor={
        editingId ? (
          <TokenEditorPanel
            key={editingId}
            token={editingToken}
            tokens={doc.tokens}
            modes={modes}
            anchorRef={editorAnchorRef}
            onPreview={editingToken ? applyPreview : undefined}
            onSave={save}
            onClose={closeEditor}
          />
        ) : null
      }
    />
  );
}
