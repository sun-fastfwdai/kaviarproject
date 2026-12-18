/** What Brand · Docs will keep. Shared by the page and the upload route. */
export const DOC_MAX = 50 * 1024 * 1024;

export const DOC_EXT = new Set(["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "csv", "txt", "rtf", "md", "zip", "png", "jpg", "jpeg", "webp", "gif", "heic", "key", "pages", "numbers"]);

const MIME: Record<string, string> = {
  pdf: "application/pdf", doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv", txt: "text/plain", rtf: "application/rtf", md: "text/markdown", zip: "application/zip",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", heic: "image/heic",
};

export const docExt = (name: string) => name.toLowerCase().match(/\.([a-z0-9]{1,8})$/)?.[1] ?? "";

export const docMime = (name: string, type: string) => (type && type !== "application/octet-stream" ? type : MIME[docExt(name)] ?? "application/octet-stream");

export const docName = (name: string) => name.replace(/[\\/]/g, " ").trim().slice(0, 120);
