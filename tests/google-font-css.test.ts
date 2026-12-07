import { describe, expect, it } from "vitest";
import {
  isWebFontCssUrl,
  parseFontFaceCss,
  webFontCssUrl,
  weightsInUrl
} from "../src/core/fonts/google-css";

const LATIN = `/* latin */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(https://fonts.gstatic.com/s/inter/v20/a.woff2) format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+2000-206F;
}
/* latin */
@font-face {
  font-family: 'Inter';
  font-style: italic;
  font-weight: 700;
  src: url(https://fonts.gstatic.com/s/inter/v20/b.woff2) format('woff2');
  unicode-range: U+0000-00FF;
}`;

describe("parseFontFaceCss", () => {
  it("reads family, weight, style and range off each block", () => {
    const faces = parseFontFaceCss(LATIN);
    expect(faces).toHaveLength(2);
    expect(faces[0]).toMatchObject({
      family: "Inter",
      style: "normal",
      weight: 400,
      src: "https://fonts.gstatic.com/s/inter/v20/a.woff2",
      range: "U+0000-00FF, U+0131, U+2000-206F"
    });
    expect(faces[1]).toMatchObject({ style: "italic", weight: 700 });
  });

  it("keeps the unicode range that makes 200 CJK slices coexist", () => {
    const css = `@font-face {
  font-family: 'Noto Sans SC';
  font-style: normal;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/notosanssc/v41/x1.woff2) format('woff2');
  unicode-range: U+460-52F;
}
@font-face {
  font-family: 'Noto Sans SC';
  font-style: normal;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/notosanssc/v41/x2.woff2) format('woff2');
  unicode-range: U+530-5FF;
}`;
    const faces = parseFontFaceCss(css);
    expect(faces.map((f) => f.range)).toEqual(["U+460-52F", "U+530-5FF"]);
    expect(faces[0].family).toBe("Noto Sans SC");
  });

  it("prefers the woff2 source and falls back to any url", () => {
    const css = `@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/inter/v20/a.woff) format('woff'),
       url(https://fonts.gstatic.com/s/inter/v20/b.woff2) format('woff2');
}`;
    expect(parseFontFaceCss(css)[0].src).toBe("https://fonts.gstatic.com/s/inter/v20/b.woff2");
  });

  it("accepts a truetype-only answer, which is what a non-browser agent gets", () => {
    const css = `@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/inter/v20/a.ttf) format('truetype');
}`;
    expect(parseFontFaceCss(css)).toHaveLength(1);
    expect(parseFontFaceCss(css)[0].src).toMatch(/\.ttf$/);
  });

  it("drops a block with no family or no source", () => {
    const css = `@font-face { font-family: 'Ghost'; font-weight: 400 }
@font-face { font-style: normal; src: url(https://x/y.woff2) format('woff2') }`;
    expect(parseFontFaceCss(css)).toEqual([]);
  });
});

describe("webFontCssUrl", () => {
  it("spells a space in the family the way the endpoint needs it", () => {
    expect(webFontCssUrl("Noto Sans SC", [400])).toBe(
      "https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@400&display=swap"
    );
  });

  it("asks for every weight the document uses, sorted and deduplicated", () => {
    expect(webFontCssUrl("Inter", [700, 400, 400])).toContain("wght@400;700");
  });

  it("omits the axis when no weight is given", () => {
    expect(webFontCssUrl("Inter", [])).toBe(
      "https://fonts.googleapis.com/css2?family=Inter&display=swap"
    );
  });
});

describe("weightsInUrl", () => {
  it("reads back what the builder wrote", () => {
    expect(weightsInUrl(webFontCssUrl("Inter", [400, 700]))).toEqual([400, 700]);
    expect(weightsInUrl(webFontCssUrl("Inter", []))).toEqual([]);
  });
});

describe("isWebFontCssUrl", () => {
  it("separates a stylesheet url from a font file url", () => {
    expect(isWebFontCssUrl(webFontCssUrl("Inter", [400]))).toBe(true);
    expect(isWebFontCssUrl("https://fonts.gstatic.com/s/inter/v20/a.woff2")).toBe(false);
    expect(isWebFontCssUrl("data:font/woff2;base64,AA")).toBe(false);
    expect(isWebFontCssUrl(undefined)).toBe(false);
  });
});
