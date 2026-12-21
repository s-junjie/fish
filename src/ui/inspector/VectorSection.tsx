import { Move, PaintBucket, PenTool, Spline, SquareRoundCorner } from "lucide-react";
import type { ComponentChildren } from "preact";
import type {
  HandleMirroring,
  PathElement,
  VectorNetwork,
  VertexStrokeCap
} from "../../core/dsl/types";
import type { VectorEditTool } from "../../core/tools";
import { ensurePathNetwork } from "../../core/geometry/path-convert";
import { moveVertices, round2, setVertexMirror, vertexIncidenceCount } from "../../core/geometry/vector-network";
import { Button } from "../Button";
import { SUB_LABEL_CLASS } from "../label-tier";
import { ROW_SPREAD_CLASS } from "../row-style";
import { ScrubInput } from "../ScrubInput";
import { SegmentedControl } from "../SegmentedControl";
import { Select } from "../Select";
import { Section } from "./SectionHeader";
import { t } from "../../i18n";

const MIXED_SENTINEL = "__mixed__";

function uniformOf<T, V>(items: readonly T[], read: (item: T) => V): { value: V; mixed: boolean } | null {
  if (items.length === 0) return null;
  const first = read(items[0]);
  return { value: first, mixed: items.some((it) => read(it) !== first) };
}

function MirrorIcon({ children }: { children: ComponentChildren }) {
  return (
    <svg width="22" height="16" viewBox="0 0 24 18" fill="none" stroke="currentColor" strokeWidth="1.75">
      <path d="M 4 15 C 4 10, 8 7, 12 7 C 15 7, 19 10, 20 15" strokeOpacity="0.35" />
      {children}
      <circle cx="12" cy="7" r="1.6" className="fill-field" />
    </svg>
  );
}

interface VectorSectionProps {
  pathElement: PathElement;
  selectedVertexIds: Set<number>;
  onSelectOnlyVertex: (idx: number) => void;
  vectorTool: VectorEditTool;
  onVectorToolChange: (tool: VectorEditTool) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onCommitNetwork: (net: VectorNetwork, transient?: boolean) => void;
  onJoinSelection: () => void;
  onSetMirrorMode: (vIdx: number, mode: HandleMirroring) => void;
  onSetFillRule?: (rule: "nonzero" | "evenodd") => void;
  onExitPathEdit: (forceExit?: boolean) => void;
}

export function VectorSection({
  pathElement,
  selectedVertexIds,
  vectorTool,
  onVectorToolChange,
  onDragStart,
  onDragEnd,
  onCommitNetwork,
  onJoinSelection,
  onSetMirrorMode,
  onSetFillRule,
  onExitPathEdit
}: VectorSectionProps) {
  const network = pathElement.network ?? ensurePathNetwork(pathElement);
  const selectedList = [...selectedVertexIds].filter(
    (idx) => idx >= 0 && idx < network.vertices.length
  );
  const primaryIdx = selectedList.length === 1 ? selectedList[0] : null;
  const primaryVertex = primaryIdx !== null ? network.vertices[primaryIdx] : null;

  const commitCoord = (axis: "x" | "y", val: number, discrete?: boolean) => {
    if (primaryIdx === null || !primaryVertex) return;
    const dx = axis === "x" ? val - primaryVertex.x : 0;
    const dy = axis === "y" ? val - primaryVertex.y : 0;
    onCommitNetwork(moveVertices(network, [primaryIdx], round2(dx), round2(dy)), !discrete);
  };

  const radiusSummary = uniformOf(selectedList, (idx) => network.vertices[idx].cornerRadius ?? 0);
  const cornerRadiusVal = radiusSummary?.value ?? 0;
  const cornerRadiusMixed = radiusSummary?.mixed ?? false;

  const applyCornerRadius = (val: number, discrete?: boolean) => {
    if (selectedList.length === 0) return;
    const nextRadius = Math.max(0, round2(val));
    const selectedSet = new Set(selectedList);
    const vertices = network.vertices.map((v, i) => {
      if (!selectedSet.has(i)) return v;
      const copy = { ...v };
      if (nextRadius > 0) copy.cornerRadius = nextRadius;
      else delete copy.cornerRadius;
      return copy;
    });
    onCommitNetwork({ ...network, vertices }, !discrete);
  };

  const allDegree2 =
    selectedList.length > 0 &&
    selectedList.every((idx) => vertexIncidenceCount(network, idx) === 2);

  const mirrorSummary = uniformOf(selectedList, (idx) => network.vertices[idx].mirror ?? "none");
  const mirrorValue: HandleMirroring | "" = mirrorSummary && !mirrorSummary.mixed ? mirrorSummary.value : "";

  const applyMirrorMode = (mode: HandleMirroring) => {
    if (!allDegree2) return;
    if (selectedList.length === 1) {
      onSetMirrorMode(selectedList[0], mode);
      return;
    }
    let next = network;
    for (const idx of selectedList) {
      next = setVertexMirror(next, idx, mode);
    }
    onCommitNetwork(next, false);
  };

  const allDegree1 =
    selectedList.length > 0 &&
    selectedList.every((idx) => vertexIncidenceCount(network, idx) === 1);

  const capSummary = allDegree1
    ? uniformOf(selectedList, (idx) => network.vertices[idx].strokeCap ?? "butt")
    : null;
  const capMixed = capSummary?.mixed ?? false;
  const capValue = capMixed ? MIXED_SENTINEL : (capSummary?.value ?? "butt");

  const applyStrokeCap = (nextCap: string) => {
    if (!allDegree1 || nextCap === MIXED_SENTINEL) return;
    const cap = nextCap as VertexStrokeCap;
    const selectedSet = new Set(selectedList);
    const vertices = network.vertices.map((v, i) =>
      selectedSet.has(i) ? { ...v, strokeCap: cap } : v
    );
    onCommitNetwork({ ...network, vertices }, false);
  };

  const defaultRule = pathElement.fillRule ?? "nonzero";
  const regionRuleSummary = network.regions?.length
    ? uniformOf(network.regions, (r) => r.windingRule ?? "nonzero")
    : null;
  const fillRuleValue: "nonzero" | "evenodd" | "" = regionRuleSummary
    ? regionRuleSummary.mixed
      ? ""
      : regionRuleSummary.value
    : defaultRule;

  const applyFillRule = (rule: "nonzero" | "evenodd") => {
    if (onSetFillRule) {
      onSetFillRule(rule);
      return;
    }
    const regions = network.regions?.map((r) => ({ ...r, windingRule: rule }));
    onCommitNetwork({ ...network, ...(regions ? { regions } : {}) }, false);
  };

  return (
    <Section
      id="vector"
      title={t("vector.title")}
      trailing={
        <Button variant="primary" size="text" onClick={() => onExitPathEdit(true)} title={t("vector.exitEdit")}>
          {t("vector.done")}
        </Button>
      }
    >
      <SegmentedControl<VectorEditTool>
        className="w-full"
        value={vectorTool}
        onChange={onVectorToolChange}
        items={[
          { value: "move", icon: <Move size={13} />, title: t("vector.toolMove"), grow: true },
          { value: "pen", icon: <PenTool size={13} />, title: t("vector.toolPen"), grow: true },
          { value: "bend", icon: <Spline size={13} />, title: t("vector.toolBend"), grow: true },
          { value: "bucket", icon: <PaintBucket size={13} />, title: t("vector.toolBucket"), grow: true }
        ]}
      />

      {primaryVertex && (
        <div className="grid grid-cols-2 gap-1.5">
          <ScrubInput
            label="X"
            value={primaryVertex.x}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(val, discrete) => commitCoord("x", val, discrete)}
          />
          <ScrubInput
            label="Y"
            value={primaryVertex.y}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={(val, discrete) => commitCoord("y", val, discrete)}
          />
        </div>
      )}

      {selectedList.length > 0 && (
        <>
          <ScrubInput
            label={<SquareRoundCorner size={11} className="shrink-0" />}
            value={cornerRadiusMixed ? undefined : cornerRadiusVal}
            mixed={cornerRadiusMixed}
            min={0}
            title={t("properties.cornerRadius")}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onChange={applyCornerRadius}
          />

          <div className="space-y-1">
            <span className={SUB_LABEL_CLASS}>{t("vector.mirroring")}</span>
            <SegmentedControl<HandleMirroring>
              className="w-full"
              disabled={!allDegree2}
              value={mirrorValue as HandleMirroring}
              onChange={applyMirrorMode}
              items={[
                {
                  value: "none",
                  title: t("vector.mirrorNone"),
                  grow: true,
                  icon: (
                    <MirrorIcon>
                      <path d="M8 13L12 7H18" />
                      <circle cx="8" cy="13" r="1.1" fill="currentColor" stroke="none" />
                      <circle cx="18" cy="7" r="1.1" fill="currentColor" stroke="none" />
                    </MirrorIcon>
                  )
                },
                {
                  value: "angle",
                  title: t("vector.mirrorAngle"),
                  grow: true,
                  icon: (
                    <MirrorIcon>
                      <line x1="7" y1="7" x2="18" y2="7" />
                      <circle cx="7" cy="7" r="1.1" fill="currentColor" stroke="none" />
                      <circle cx="18" cy="7" r="1.1" fill="currentColor" stroke="none" />
                    </MirrorIcon>
                  )
                },
                {
                  value: "all",
                  title: t("vector.mirrorAll"),
                  grow: true,
                  icon: (
                    <MirrorIcon>
                      <line x1="5" y1="7" x2="19" y2="7" />
                      <circle cx="5" cy="7" r="1.1" fill="currentColor" stroke="none" />
                      <circle cx="19" cy="7" r="1.1" fill="currentColor" stroke="none" />
                    </MirrorIcon>
                  )
                }
              ]}
            />
          </div>

          {allDegree1 && (
            <div className={ROW_SPREAD_CLASS}>
              <span className={SUB_LABEL_CLASS}>{t("paint.cap")}</span>
              <Select
                className="w-32"
                aria-label={t("paint.cap")}
                title={t("paint.cap")}
                value={capValue}
                onChange={applyStrokeCap}
              >
                {capMixed && <option value={MIXED_SENTINEL}>{t("vector.capMixed")}</option>}
                <option value="butt">{t("paint.capButt")}</option>
                <option value="round">{t("paint.capRound")}</option>
                <option value="square">{t("paint.capSquare")}</option>
                <option value="arrow-lines">{t("vector.capArrowLines")}</option>
                <option value="arrow-triangle">{t("vector.capArrowTriangle")}</option>
              </Select>
            </div>
          )}

          {selectedList.length >= 2 && (
            <Button variant="bar" onClick={onJoinSelection}>
              {t("vector.join")}
            </Button>
          )}
        </>
      )}

      <div className={ROW_SPREAD_CLASS}>
        <span className={SUB_LABEL_CLASS}>{t("vector.fillRule")}</span>
        <SegmentedControl<"nonzero" | "evenodd">
          className="w-32"
          value={fillRuleValue as "nonzero" | "evenodd"}
          onChange={applyFillRule}
          items={[
            { value: "nonzero", label: t("vector.fillRuleNonzero"), grow: true },
            { value: "evenodd", label: t("vector.fillRuleEvenodd"), grow: true }
          ]}
        />
      </div>
    </Section>
  );
}
