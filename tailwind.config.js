/** @type {import('tailwindcss').Config} */
import {
  color,
  cssVariables,
  duration,
  easing,
  radius,
  shadow
} from "./tailwind.tokens.js";

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}"
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ["system-ui", "-apple-system", "BlinkMacSystemFont", "Segoe UI",
               "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "SF Mono", "Menlo", "Consolas",
               "Liberation Mono", "monospace"],
      },
      fontSize: {
        micro: ["9px", { lineHeight: "1", letterSpacing: "0.18em", fontWeight: "600" }],
        ui: ["12px", { lineHeight: "1.45" }],
        readout: ["12px", { lineHeight: "1.2", letterSpacing: "-0.02em" }],
        display: ["15px", { lineHeight: "1.2", letterSpacing: "-0.01em", fontWeight: "600" }],
        displaySm: ["13px", { lineHeight: "1.2", letterSpacing: "-0.01em", fontWeight: "600" }],
        row: ["10.5px", { lineHeight: "1.3", letterSpacing: "-0.01em" }],
        tab: ["11px", { lineHeight: "1.3", letterSpacing: "0.02em" }],
        unit: ["8.5px", { lineHeight: "1", letterSpacing: "0.04em" }],
        code: ["10px", { lineHeight: "1.2", letterSpacing: "0" }],
        meta: ["9.5px", { lineHeight: "1.2", letterSpacing: "0" }],
        tag: ["8.5px", { lineHeight: "1", letterSpacing: "0.1em" }],
      },

      borderRadius: {
        panel: radius("panel"),
        ctl: radius("ctl"),
        swatch: radius("swatch"),
        pill: radius("pill"),
        dock: radius("dock"),
        "dock-ctl": radius("dock-ctl"),
      },

      boxShadow: {
        panel: shadow("panel"),
        popover: shadow("popover"),
        modal: shadow("modal"),
      },

      transitionDuration: {
        micro: duration("micro"),
        base: duration("base"),
        slide: duration("slide"),
      },
      transitionTimingFunction: {
        snap: easing("snap"),
        slide: easing("slide"),
      },
      keyframes: {
        "pop-in": {
          from: { opacity: "0", transform: "scale(.97)" },
          to: { opacity: "1", transform: "scale(1)" },
        },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: ".45" },
        },
      },
      animation: {
        "pop-in": `pop-in ${duration("micro")} ${easing("snap")}`,
        "fade-in": `fade-in ${duration("base")} ${easing("snap")}`,
        "pulse-soft": `pulse-soft ${duration("pulse")} ${easing("soft")} infinite`,
      },

      colors: {
        paper: color("paper"),
        panel: color("panel"),
        surface: color("surface"),
        raised: color("raised"),
        field: color("field"),
        "field-active": color("field-active"),
        inset: color("inset"),
        rule: color("rule"),
        "rule-strong": color("rule-strong"),

        ink: { DEFAULT: color("ink"), dim: color("ink-dim"), muted: color("ink-muted") },

        "swatch-ring": color("swatch-ring"),

        brand: color("brand"),
        "brand-wash": color("brand-wash"),
        "brand-ink": color("brand-ink"),
        "brand-ink-soft": color("brand-ink-soft"),

        "canvas-select": color("canvas-select"),
        component: color("component"),
        coral: color("coral"),
        "snap-pink": color("snap-pink"),
        "measure-coral": color("measure-coral"),

        selection: color("selection"),
        "selection-hover": color("selection-hover"),
        "selection-subtree": color("selection-subtree"),

        "selection-solid": color("selection-solid"),
        "selection-subtree-solid": color("selection-subtree-solid"),
        "selection-subtree-hover-solid": color("selection-subtree-hover-solid"),

        "paint-row-rule": color("paint-row-rule"),
        "paint-row-rule-open": color("paint-row-rule-open"),
      },
    },
  },
  plugins: [
    ({ addBase }) => {
      addBase({ ":root": cssVariables() });
    }
  ],
}