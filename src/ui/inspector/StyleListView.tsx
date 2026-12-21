import { DesignStyle, Paint, StyleType } from "../../core/dsl/types";
import { t } from "../../i18n";
import { renderStylePreview, getStyleSubtitle } from "./StylePreview";
import { StyleCard, STYLE_CARD_TRAILING_BG } from "./StyleCard";
import { Plus, Search, Check, Edit2, Link2Off } from "lucide-react";
import { TEXT_FIELD_CLASS } from "../ScrubInput";
import { Button } from "../Button";
import { PanelHeader } from "../PanelHeader";

const HEADER_TITLE: Record<string, string> = {
  paint: "styles.colorStyles",
  stroke: "styles.strokeStyles",
  text: "styles.textStyles",
  effect: "styles.effectStyles"
};

interface StyleListViewProps {
  styleType: StyleType;
  boundStyleId?: string;
  styles: DesignStyle[];
  filterText: string;
  onFilterChange: (next: string) => void;
  onSelectStyle: (style: DesignStyle) => void;
  onEdit: (style: DesignStyle) => void;
  onDetachStyle?: () => void;
  onCreate: () => void;
  onClose: () => void;
  imageUri?: (paint: Paint) => string | undefined;
}

export function StyleListView({
  styleType,
  boundStyleId,
  styles,
  filterText,
  onFilterChange,
  onSelectStyle,
  onEdit,
  onDetachStyle,
  onCreate,
  onClose,
  imageUri
}: StyleListViewProps) {
  return (
    <>
      <PanelHeader
        title={t(HEADER_TITLE[styleType] ?? "styles.title")}
        onClose={onClose}
        className="pb-2 border-b border-rule-strong"
        actions={
          <>
            {boundStyleId && onDetachStyle && (
              <Button
                size="icon"
                type="button"
                onClick={() => {
                  onDetachStyle();
                  onClose();
                }}
                title={t("styles.detachStyle")}
                aria-label={t("styles.detachStyle")}
              >
                <Link2Off size={13} />
              </Button>
            )}
            <Button
              size="icon"
              type="button"
              onClick={onCreate}
              title={t("styles.createStyle")}
              aria-label={t("styles.createStyle")}
            >
              <Plus size={14} />
            </Button>
          </>
        }
      />

      {}
      <div className="pt-2 pb-1">
        <div className="relative flex items-center">
          <Search size={11} className="absolute left-2 text-ink-dim pointer-events-none" />
          <input
            type="text"
            name="style-search"
            value={filterText}
            onInput={(e) => onFilterChange((e.target as HTMLInputElement).value)}
            placeholder={t("styles.searchStyles")}
            className={`${TEXT_FIELD_CLASS} pl-6`}
          />
        </div>
      </div>

      {}
      <div className="flex-1 overflow-y-auto -mx-2.5 px-2.5 pt-2 space-y-1.5 max-h-60">
        {styles.length === 0 ? (
          <div className="py-6 text-center text-ink-dim text-ui">
            <p>{t("styles.noStyles")}</p>
          </div>
        ) : (
          styles.map((style) => {
            const isBound = style.id === boundStyleId;
            return (
              <StyleCard
                key={style.id}
                rowProps={{
                  "data-style-list-row": style.id,
                  "data-style-list-bound": isBound ? "1" : undefined
                }}
                className="group"
                selected={isBound}
                onClick={() => onSelectStyle(style)}
                preview={renderStylePreview(style, undefined, imageUri)}
                name={style.name}
                subtitle={getStyleSubtitle(style) || undefined}
                trailing={
                  <>
                    {}
                    <Button
                      size="icon"
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(style);
                      }}
                      title={t("styles.editStyle")}
                      aria-label={t("styles.editStyle")}
                      className={`${STYLE_CARD_TRAILING_BG} opacity-0 group-hover:opacity-100 transition-[background-color,opacity] ease-snap duration-micro`}
                    >
                      <Edit2 size={11} />
                    </Button>
                    {isBound && <Check size={12} className="text-brand-strong shrink-0" />}
                  </>
                }
              />
            );
          })
        )}
      </div>
    </>
  );
}
