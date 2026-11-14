import { cancelRender, continueRender, delayRender } from "remotion";
import { loadFont } from "@remotion/fonts";
import caveat500 from "kit-fonts/caveat/files/caveat-latin-500-normal.woff2";
import caveat700 from "kit-fonts/caveat/files/caveat-latin-700-normal.woff2";
import inter400 from "kit-fonts/inter/files/inter-latin-400-normal.woff2";
import inter500 from "kit-fonts/inter/files/inter-latin-500-normal.woff2";
import inter600 from "kit-fonts/inter/files/inter-latin-600-normal.woff2";
import inter700 from "kit-fonts/inter/files/inter-latin-700-normal.woff2";
import mono400 from "kit-fonts/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2";
import mono500 from "kit-fonts/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2";

const FONT_FILES: ReadonlyArray<{ family: string; weight: string; url: string }> = [
  { family: "Inter", weight: "400", url: inter400 },
  { family: "Inter", weight: "500", url: inter500 },
  { family: "Inter", weight: "600", url: inter600 },
  { family: "Inter", weight: "700", url: inter700 },
  { family: "Caveat", weight: "500", url: caveat500 },
  { family: "Caveat", weight: "700", url: caveat700 },
  { family: "JetBrains Mono", weight: "400", url: mono400 },
  { family: "JetBrains Mono", weight: "500", url: mono500 },
];

let loading: Promise<void> | undefined;

/** Loads every kit font once, from the bundle (no network), and holds the render until all of them are ready. */
export function loadKitFonts(): Promise<void> {
  if (loading !== undefined) return loading;
  const handle = delayRender("Loading kit fonts");
  loading = Promise.all(FONT_FILES.map(({ family, weight, url }) => loadFont({ family, url, weight, style: "normal", format: "woff2" })))
    .then(() => continueRender(handle))
    .catch((error: unknown) => cancelRender(error));
  return loading;
}
