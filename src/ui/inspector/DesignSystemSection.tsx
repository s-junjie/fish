import { useState } from "preact/hooks";
import { SwatchBook } from "lucide-react";
import type { DesignDocument } from "../../core/dsl/types";
import { t } from "../../i18n";
import { Button } from "../Button";
import { SegmentedControl } from "../SegmentedControl";
import { Section } from "./SectionHeader";
import { ColorTokenList } from "./ColorTokenList";
import { NumberTokenList } from "./NumberTokenList";
import { LocalStylesSection } from "./LocalStylesSection";

type DesignSystemTab = "tokens" | "styles";

interface DesignSystemSectionProps {
  doc: DesignDocument;
  docRef: { current: DesignDocument };
  setDoc: (updater: (doc: DesignDocument) => DesignDocument) => void;
  commitSnapshot: (newDoc: DesignDocument) => void;
  isTableOpen: boolean;
  onToggleTable: () => void;
}

export function DesignSystemSection({
  doc,
  docRef,
  setDoc,
  commitSnapshot,
  isTableOpen,
  onToggleTable
}: DesignSystemSectionProps) {
  const [tab, setTab] = useState<DesignSystemTab>("tokens");

  return (
    <Section
      id="designSystem"
      title={t("tokens.designSystem")}
      data-design-system-section="1"
      trailing={
        <Button
          size="iconLg"
          type="button"
          onClick={onToggleTable}
          title={t("tokens.openTablePanel")}
          aria-label={t("tokens.openTablePanel")}
          className={`flex items-center justify-center shrink-0 rounded-swatch ${
            isTableOpen ? "text-brand-strong bg-raised hover:text-brand-strong" : "text-ink-muted hover:text-ink"
          }`}
        >
          <SwatchBook size={14} />
        </Button>
      }
    >
      <SegmentedControl
        items={[
          { value: "tokens", label: t("tokens.tabTokens"), grow: true },
          { value: "styles", label: t("tokens.tabStyles"), grow: true }
        ]}
        value={tab}
        onChange={setTab}
        className="flex w-full min-w-0"
        rowProps={{ "data-design-system-tabs": "1" }}
      />

      {tab === "tokens" ? (
        <div className="space-y-4">
          <ColorTokenList
            doc={doc}
            docRef={docRef}
            setDoc={setDoc}
            commitSnapshot={commitSnapshot}
          />
          <NumberTokenList doc={doc} docRef={docRef} commitSnapshot={commitSnapshot} />
        </div>
      ) : (
        <LocalStylesSection
          doc={doc}
          docRef={docRef}
          commitSnapshot={commitSnapshot}
          styleTypes={["paint", "stroke", "text", "effect", "layoutGuide"]}
          createStyleTypes={["paint", "stroke", "text", "effect", "layoutGuide"]}
          showStylePreview={false}
        />
      )}
    </Section>
  );
}
