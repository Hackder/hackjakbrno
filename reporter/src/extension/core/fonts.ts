import { browser } from "wxt/browser";

// Fira Sans, Chameleon's UI font, shipped with the extension (public/fonts,
// from @fontsource/fira-sans 5.3.0, OFL). A shadow root cannot declare
// @font-face, so the faces go on the document under our own family name
// (ui/styles.css uses it).
const FONT_FAMILY = "Hack Reporter Fira Sans";

const LATIN =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

export function registerFonts() {
  for (const weight of ["400", "500"]) {
    for (const [subset, unicodeRange] of [
      ["latin", LATIN],
      ["latin-ext", LATIN_EXT],
    ] as const) {
      // Chrome only: getURL's typing needs WXT's generated files, the id does not.
      const url = `chrome-extension://${browser.runtime.id}/fonts/fira-sans-${subset}-${weight}-normal.woff2`;
      document.fonts.add(
        new FontFace(FONT_FAMILY, `url(${url}) format("woff2")`, {
          weight,
          unicodeRange,
          display: "swap",
        }),
      );
    }
  }
}
