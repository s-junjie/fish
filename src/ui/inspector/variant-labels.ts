import { t } from "../../i18n";
import type { VariantLabels } from "../../core/interactions/component-variants";

export const VARIANT_LABELS: VariantLabels = {
  property: (n) => (n === 1 ? t("component.property") : t("component.propertyN", { n })),
  firstValue: t("component.defaultValue"),
  nthValue: (n) => t("component.variantN", { n })
};
