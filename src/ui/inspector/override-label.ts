import { t } from "../../i18n";

export function overrideLabel(field: string): string {
  const key = `component.overrideLabel.${field}`;
  const label = t(key);
  return label === key ? field : label;
}
