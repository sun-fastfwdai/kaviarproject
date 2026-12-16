import { Chivo_Mono, Instrument_Sans, Pixelify_Sans } from "next/font/google";

const pixel = Pixelify_Sans({ variable: "--v2-pixel-en", subsets: ["latin"] });
const sans = Instrument_Sans({ variable: "--v2-sans-en", subsets: ["latin"] });
const mono = Chivo_Mono({ variable: "--v2-mono-en", subsets: ["latin"] });

/** Put on an element around every page that uses the public design. */
export const siteFonts = [pixel, sans, mono].map((f) => f.variable).join(" ");
