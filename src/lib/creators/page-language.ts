const LANGUAGE_ALIAS: Record<string, string> = {
  en: "english", eng: "english", english: "english",
  es: "spanish", spa: "spanish", spanish: "spanish", espanol: "spanish",
  fr: "french", fra: "french", french: "french",
  de: "german", deu: "german", german: "german",
  pt: "portuguese", por: "portuguese", portuguese: "portuguese",
  ko: "korean", kor: "korean", korean: "korean",
  ja: "japanese", jpn: "japanese", japanese: "japanese",
  zh: "chinese", zho: "chinese", chinese: "chinese",
  vi: "vietnamese", vie: "vietnamese", vietnamese: "vietnamese",
  it: "italian", ita: "italian", italian: "italian",
  ar: "arabic", ara: "arabic", arabic: "arabic",
  hi: "hindi", hin: "hindi", hindi: "hindi",
  tl: "tagalog", tgl: "tagalog", tagalog: "tagalog", filipino: "tagalog",
  id: "indonesian", ind: "indonesian", indonesian: "indonesian",
  nl: "dutch", nld: "dutch", dutch: "dutch",
  ru: "russian", rus: "russian", russian: "russian",
  unknown: "unknown",
};

function normalizePart(value: string) {
  const text = value.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  return LANGUAGE_ALIAS[text] || text;
}

/** Store one language label, mapping ISO codes onto the full English name. */
export function languageOf(value: unknown, open: { caption: string }[]): string {
  const given = String(value || "").trim().toLowerCase().slice(0, 40);
  if (given) {
    return given.split("|").map(normalizePart).filter(Boolean).map((part) => part.slice(0, 40)).join("|").slice(0, 40);
  }
  const captions = open.map((video) => video.caption).join(" ");
  if (/[\uac00-\ud7af]/.test(captions)) return "korean";
  if (/[A-Za-z]{3,}/.test(captions)) return "english";
  return "";
}
