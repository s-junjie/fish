import { BOOLEAN_OPS } from "../../core/dsl/schema-enums";
import type { BooleanElement, BooleanOp, DesignDocument, DesignElement } from "../../core/dsl/types";
import { getActivePage, updateActivePageElements } from "../../core/dsl/document-ops";
import { flattenElement } from "../../core/geometry/path-ops";
import { syncBooleanBounds } from "../../core/geometry/boolean-ops";
import { mapElements } from "../../core/geometry/tree-ops";
import { relayoutDocumentTree } from "../../core/compile";
import { t } from "../../i18n";
import { BooleanMark } from "../BooleanMark";
import { Button } from "../Button";
import { SegmentedControl } from "../SegmentedControl";
import { Section } from "./SectionHeader";

interface BooleanSectionProps {
  elements: DesignElement[];
  docRef: { current: DesignDocument };
  onCommitSnapshot: (newDoc: DesignDocument) => void;
}

const OP_LABEL_KEY: Record<BooleanOp, string> = {
  union: "boolean.opUnion",
  subtract: "boolean.opSubtract",
  intersect: "boolean.opIntersect",
  exclude: "boolean.opExclude"
};

export function BooleanSection({ elements, docRef, onCommitSnapshot }: BooleanSectionProps) {
  if (elements.length === 0 || !elements.every((el) => el.type === "boolean")) {
    return null;
  }

  const booleans = elements as BooleanElement[];
  const firstOp = booleans[0].booleanOp;
  const allSameOp = booleans.every((el) => el.booleanOp === firstOp);
  const selectedIds = new Set(booleans.map((el) => el.id));

  const handleOpChange = (op: BooleanOp) => {
    const page = getActivePage(docRef.current);
    const updated = mapElements(page.children, (el) =>
      selectedIds.has(el.id) && el.type === "boolean"
        ? syncBooleanBounds({ ...el, booleanOp: op })
        : el
    );
    onCommitSnapshot(updateActivePageElements(docRef.current, relayoutDocumentTree(updated)));
  };

  const handleFlatten = () => {
    const page = getActivePage(docRef.current);
    const updated = mapElements(page.children, (el) =>
      selectedIds.has(el.id) && el.type === "boolean" ? flattenElement(el) : el
    );
    onCommitSnapshot(updateActivePageElements(docRef.current, relayoutDocumentTree(updated)));
  };

  return (
    <Section id="boolean" title={t("boolean.section")}>
      <SegmentedControl<BooleanOp>
        rowProps={{ "data-testid": "boolean-op-control" }}
        value={allSameOp ? firstOp : ("" as BooleanOp)}
        onChange={handleOpChange}
        items={BOOLEAN_OPS.map((op) => ({
          value: op,
          icon: <BooleanMark op={op} size={13} />,
          title: t(OP_LABEL_KEY[op]),
          grow: true,
          attrs: {
            "data-testid": `boolean-op-${op}`,
            "aria-label": t(OP_LABEL_KEY[op])
          }
        }))}
      />
      <Button
        variant="boxed"
        block
        type="button"
        data-testid="boolean-flatten"
        onClick={handleFlatten}
      >
        {t("boolean.flatten")}
      </Button>
    </Section>
  );
}
