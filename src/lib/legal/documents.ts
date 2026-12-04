/**
 * MyLegal documents (specification §06). Pure rules: accepted file types, a
 * check that the bytes really are what the extension says (a basic safety
 * check — the portal has no antivirus engine, so this is recorded as
 * "basic checks passed", never as "scanned"), and labels.
 */

export const MAX_BYTES = 50 * 1024 * 1024;

export const DOC_CATEGORY_LABEL: Record<string, string> = {
  summons: "Summons / writ",
  pleading: "Pleading / submission",
  opinion: "Legal opinion",
  correspondence: "Correspondence",
  evidence: "Evidence",
  judgment: "Judgment / decision",
  court_order: "Court order",
  engagement_letter: "Engagement letter",
  contract: "Contract",
  other: "Other",
};

export const DOC_CLASS_LABEL: Record<string, string> = {
  internal: "Internal",
  confidential: "Confidential",
  privileged: "Privileged (legal team only)",
};

type Kind = "pdf" | "zip" | "ole" | "jpg" | "png" | "tif" | "text" | "heic";
const EXT: Record<string, { kind: Kind; mime: string }> = {
  pdf: { kind: "pdf", mime: "application/pdf" },
  docx: { kind: "zip", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  xlsx: { kind: "zip", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  pptx: { kind: "zip", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  doc: { kind: "ole", mime: "application/msword" },
  xls: { kind: "ole", mime: "application/vnd.ms-excel" },
  ppt: { kind: "ole", mime: "application/vnd.ms-powerpoint" },
  msg: { kind: "ole", mime: "application/vnd.ms-outlook" },
  jpg: { kind: "jpg", mime: "image/jpeg" },
  jpeg: { kind: "jpg", mime: "image/jpeg" },
  png: { kind: "png", mime: "image/png" },
  tif: { kind: "tif", mime: "image/tiff" },
  tiff: { kind: "tif", mime: "image/tiff" },
  heic: { kind: "heic", mime: "image/heic" },
  txt: { kind: "text", mime: "text/plain" },
  csv: { kind: "text", mime: "text/csv" },
  eml: { kind: "text", mime: "message/rfc822" },
};

export const ACCEPT = Object.keys(EXT).map((e) => `.${e}`).join(",");

export function extensionOf(filename: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(filename.trim());
  return m ? m[1].toLowerCase() : "";
}

/** Before upload: is this file name and size acceptable? */
export function precheck(filename: string, size: number): string | null {
  const ext = extensionOf(filename);
  if (!EXT[ext]) return `Files of type “.${ext || "?"}” are not accepted. Use PDF, Word, Excel, PowerPoint, Outlook message, image or text.`;
  if (!(size > 0)) return "The file is empty.";
  if (size > MAX_BYTES) return "The file is larger than 50 MB.";
  return null;
}

export function mimeOf(filename: string): string {
  return EXT[extensionOf(filename)]?.mime ?? "application/octet-stream";
}

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);

/** After upload: do the stored bytes match the extension? Returns a reason when not. */
export function sniff(bytes: Uint8Array, filename: string): string | null {
  const e = EXT[extensionOf(filename)];
  if (!e) return "File type not accepted.";
  const ok: Record<Kind, () => boolean> = {
    pdf: () => starts(bytes, [0x25, 0x50, 0x44, 0x46]),
    zip: () => starts(bytes, [0x50, 0x4b, 0x03, 0x04]),
    ole: () => starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    jpg: () => starts(bytes, [0xff, 0xd8, 0xff]),
    png: () => starts(bytes, [0x89, 0x50, 0x4e, 0x47]),
    tif: () => starts(bytes, [0x49, 0x49, 0x2a, 0x00]) || starts(bytes, [0x4d, 0x4d, 0x00, 0x2a]),
    heic: () => starts(bytes, [0x66, 0x74, 0x79, 0x70], 4),
    text: () => !bytes.subarray(0, 4096).includes(0),
  };
  return ok[e.kind]() ? null : `The file's content does not match its “.${extensionOf(filename)}” extension.`;
}

/** A storage-safe name that keeps the extension. */
export function safeName(filename: string): string {
  const ext = extensionOf(filename);
  const base = filename.replace(/\.[^.]*$/, "").normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "file";
  return ext ? `${base}.${ext}` : base;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const CUSTODY_LABEL: Record<string, string> = {
  upload: "Uploaded",
  download: "Downloaded",
  preview: "Viewed",
  export: "Included in an export",
  integrity_ok: "Integrity verified",
  integrity_failed: "INTEGRITY CHECK FAILED",
  hold_on: "Placed under legal hold",
  hold_off: "Hold released",
  disposed: "Disposed of",
};
