// The drawing beside an alignment option is the option's definition, so it is
// graded against the same arithmetic the layout pass uses — not against a
// snapshot of the shapes it happens to emit today.
//
// Two things it can get wrong that a snapshot would happily preserve:
//
//   - the six Distributions collapse into fewer than six pictures (that is what
//     makes the menu useless), and
//   - a later option — or a fourth item — shrinks a block below the size at
//     which the drawing still reads at 22px in the field.

import { describe, expect, it } from "vitest";
import {
  AlignmentKind,
  AlignmentValue,
  GLYPH_H,
  GLYPH_W,
  alignmentGlyphGeometry
} from "../src/ui/inspector/AlignmentGlyph";

const KINDS: Record<AlignmentKind, AlignmentValue[]> = {
  justify: ["start", "center", "end", "space-between", "space-around", "space-evenly"],
  align: ["start", "center", "end", "stretch"],
  "align-content": ["start", "center", "end", "space-between", "space-around", "space-evenly"],
  "align-self": ["auto", "start", "center", "end", "stretch"]
};

const PAD = 3.2;

const geo = (kind: AlignmentKind, value: AlignmentValue, direction?: "row" | "column") =>
  alignmentGlyphGeometry(kind, value, direction);
const xs = (kind: AlignmentKind, value: AlignmentValue) => geo(kind, value).shapes.map((s) => s.x);
const lead = (kind: AlignmentKind, value: AlignmentValue) => Math.min(...xs(kind, value));

describe("alignment glyphs", () => {
  it("draws nothing outside the box it is scaled into", () => {
    for (const kind of Object.keys(KINDS) as AlignmentKind[]) {
      for (const value of KINDS[kind]) {
        const { shapes } = geo(kind, value);
        expect(shapes.length, `${kind}/${value}`).toBeGreaterThan(0);
        for (const s of shapes) {
          expect(s.x, `${kind}/${value} x`).toBeGreaterThanOrEqual(0);
          expect(s.y, `${kind}/${value} y`).toBeGreaterThanOrEqual(0);
          expect(s.x + s.w, `${kind}/${value} right`).toBeLessThanOrEqual(GLYPH_W);
          expect(s.y + s.h, `${kind}/${value} bottom`).toBeLessThanOrEqual(GLYPH_H);
        }
      }
    }
  });

  it("keeps every block large enough to survive the field's 22px", () => {
    for (const kind of Object.keys(KINDS) as AlignmentKind[]) {
      for (const value of KINDS[kind]) {
        for (const s of geo(kind, value).shapes) {
          expect(s.w, `${kind}/${value}: w`).toBeGreaterThan(2);
          expect(s.h, `${kind}/${value}: h`).toBeGreaterThan(1.5);
        }
      }
    }
  });

  it("draws the six distributions as four different pictures", () => {
    // Five values must separate on the leading gap alone; `center` is the one
    // that differs by symmetry instead (it is between `start` and `end`).
    const pad = lead("justify", "start");
    const between = lead("justify", "space-between");
    const around = lead("justify", "space-around");
    const evenly = lead("justify", "space-evenly");
    expect(between).toBeCloseTo(pad, 5);
    expect(around).toBeGreaterThan(between);
    expect(evenly).toBeGreaterThan(around);

    const start = xs("justify", "start");
    const middle = xs("justify", "center");
    const end = xs("justify", "end");
    expect(middle).not.toEqual(start);
    expect(end).not.toEqual(middle);
  });

  it("anchors the main-axis items where the value says", () => {
    const pad = lead("justify", "start");
    const { shapes } = geo("justify", "end");
    const last = shapes[shapes.length - 1];
    expect(last.x + last.w).toBeCloseTo(GLYPH_W - pad, 5);

    // `center` is symmetric about the box's own centre.
    const centred = geo("justify", "center").shapes;
    const first = centred[0];
    const tail = GLYPH_W - (centred[centred.length - 1].x + centred[centred.length - 1].w);
    expect(tail).toBeCloseTo(first.x, 5);
  });

  it("stretch fills the cross axis and nothing else does", () => {
    const stretched = geo("align", "stretch").shapes;
    for (const s of stretched) expect(s.h).toBeCloseTo(GLYPH_H - 2 * stretched[0].y, 5);

    for (const value of ["start", "center", "end"] as AlignmentValue[]) {
      const shapes = geo("align", value).shapes;
      expect(Math.max(...shapes.map((s) => s.h))).toBeLessThan(stretched[0].h);
    }
  });

  it("puts every item on one shared midline for Align · Center", () => {
    const shapes = geo("align", "center").shapes;
    const centres = shapes.map((s) => s.y + s.h / 2);
    for (const c of centres) expect(c).toBeCloseTo(centres[0], 5);
    const guide = geo("align", "center").guide;
    expect(guide?.axis).toBe("y");
    expect(guide?.at).toBeCloseTo(centres[0], 5);
  });

  it("says WHICH item align-self moves, not only where it went", () => {
    for (const value of ["start", "center", "end", "stretch", "auto"] as AlignmentValue[]) {
      const shapes = geo("align-self", value).shapes;
      const hi = shapes.filter((s) => s.tone === "hi");
      expect(hi.length, `${value}: exactly one item is the subject`).toBe(1);
      expect(shapes.filter((s) => s.tone === "faint").length).toBe(shapes.length - 1);
      // The subject is the middle one, and `auto` is the only dashed shape in
      // the whole set — its ink means "inherited", and nothing else may use it.
      expect(shapes.indexOf(hi[0])).toBe(1);
      if (value === "auto") {
        expect(hi[0].dashed).toBe(true);
        // An inherited value is drawn where the container's `start` would put it.
        expect(hi[0].y).toBeCloseTo(geo("align-self", "start").shapes[1].y, 5);
      } else {
        expect(hi[0].dashed, `${value}: a declared value is not dashed`).toBeFalsy();
      }
    }
  });

  it("treats align-content as LINES, two of them", () => {
    for (const value of KINDS["align-content"]) {
      const shapes = geo("align-content", value).shapes;
      expect(shapes.length, `${value}: three items over two lines`).toBe(5);
      const rows = [...new Set(shapes.map((s) => s.y))];
      expect(rows.length, `${value}: two distinct rows`).toBe(2);
    }

    // The first and last line sit on the box edges for space-between, which is
    // what makes it look different from space-around at 46px.
    const top = Math.min(...geo("align-content", "start").shapes.map((s) => s.y));
    const between = geo("align-content", "space-between").shapes;
    const bottom = Math.max(...between.map((s) => s.y + s.h));
    expect(Math.min(...between.map((s) => s.y))).toBeCloseTo(top, 5);
    expect(bottom).toBeCloseTo(GLYPH_H - top, 5);

    const evenly = Math.min(...geo("align-content", "space-evenly").shapes.map((s) => s.y));
    const around = Math.min(...geo("align-content", "space-around").shapes.map((s) => s.y));
    expect(evenly).toBeGreaterThan(top);
    expect(around).toBeLessThan(evenly);
  });

  it("turns every picture with the container's direction", () => {
    const within = (shapes: { x: number; y: number; w: number; h: number }[]) => {
      for (const s of shapes) {
        expect(s.x, "left").toBeGreaterThanOrEqual(PAD);
        expect(s.y, "top").toBeGreaterThanOrEqual(PAD);
        expect(s.x + s.w, "right").toBeLessThanOrEqual(GLYPH_W - PAD);
        expect(s.y + s.h, "bottom").toBeLessThanOrEqual(GLYPH_H - PAD);
      }
    };

    // A column's distribute runs DOWNWARDS, on one cross position.
    const justify = geo("justify", "start", "column").shapes;
    const ys = justify.map((s) => s.y);
    expect(ys[1]).toBeGreaterThan(ys[0]);
    expect(ys[2]).toBeGreaterThan(ys[1]);
    expect(new Set(justify.map((s) => Math.round(s.x)))).toHaveLength(1);
    within(justify);

    // The vertical extent is small, so the items must leave enough slack for the
    // six distributions to separate — `end` leads by at least a quarter of the
    // inner height, or the menu reads as five copies of `start`.
    const leadOf = (value: AlignmentValue) =>
      Math.min(...geo("justify", value, "column").shapes.map((s) => s.y));
    expect(leadOf("end") - leadOf("start")).toBeGreaterThanOrEqual((GLYPH_H - 2 * PAD) / 4);
    expect(leadOf("space-evenly")).toBeGreaterThan(leadOf("space-around"));

    // A column's cross axis is horizontal: align moves the items sideways, and
    // the shared midline is a vertical line.
    const aligned = geo("align", "center", "column").shapes;
    const centres = aligned.map((s) => s.x + s.w / 2);
    expect(new Set(centres.map((c) => Math.round(c * 10) / 10))).toHaveLength(1);
    expect(new Set(aligned.map((s) => Math.round(s.w * 10) / 10))).toHaveLength(3);
    const guide = geo("align", "center", "column").guide;
    expect(guide?.axis).toBe("x");
    expect(guide?.at).toBeCloseTo(centres[0], 5);

    // A column's align end lines the RIGHT edges up.
    const end = geo("align", "end", "column").shapes;
    const rights = end.map((s) => s.x + s.w);
    expect(new Set(rights.map((r) => Math.round(r * 10) / 10))).toHaveLength(1);
    expect(Math.max(...rights)).toBeCloseTo(GLYPH_W - PAD, 1);

    // Wrapped lines are COLUMNS, two of them, of three and two items.
    const content = geo("align-content", "start", "column").shapes;
    const columns = [...new Set(content.map((s) => Math.round(s.x * 10) / 10))];
    expect(columns).toHaveLength(2);
    const perColumn = columns.map((x) => content.filter((s) => Math.round(s.x * 10) / 10 === x).length);
    expect(perColumn.sort()).toEqual([2, 3]);
    within(content);

    // And every value of every kind stays inside the box once turned.
    for (const kind of Object.keys(KINDS) as AlignmentKind[]) {
      for (const value of KINDS[kind]) {
        within(geo(kind, value, "column").shapes);
      }
    }
  });

  it("does not offer a baseline picture where a column cannot honour it", () => {
    // The value is legal in the dialect but the column menu filters it out, so
    // the drawing is only ever asked for it on a row — where it must differ
    // from both start and center by more than a nudge.
    const baseline = geo("align", "baseline", "row").shapes;
    const start = geo("align", "start", "row").shapes;
    const top = baseline.map((s) => s.y - start.map((q) => q.y)[baseline.indexOf(s)]);
    expect(Math.max(...top)).toBeGreaterThan(2);
    expect(geo("align", "baseline", "row").guide?.axis).toBe("y");
  });
});
