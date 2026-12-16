import { Do_Hyeon, Noto_Sans_KR } from "next/font/google";

const hangul = Do_Hyeon({ variable: "--v2-hangul", weight: "400", preload: false });
const text = Noto_Sans_KR({ variable: "--v2-hangul-text", preload: false });

/** Korean letters. Imported only where Korean is shown: the browser fetches just the pieces a page uses. */
export const koreanFonts = `${hangul.variable} ${text.variable}`;
