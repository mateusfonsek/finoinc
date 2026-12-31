/**
 * Decode an OFX file's bytes into a string. The content decides: Banco do
 * Brasil and Nubank declare Windows-1252 in files that are UTF-8. The declared
 * character set is used when the content does not contradict it.
 */
export async function decodeOfxFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  return new TextDecoder(ofxEncoding(new Uint8Array(buf))).decode(buf);
}

/** The character set an OFX is read in: one of a fixed few, never the file's
 *  own text. */
export function ofxEncoding(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  if (looksUtf8(bytes)) return "utf-8";
  const declared = detectEncoding(new TextDecoder("ascii").decode(bytes.subarray(0, 512)));
  return declared === "utf-8" ? "windows-1252" : declared;
}

/** Accented single-byte text almost never forms valid UTF-8. A few broken
 *  characters are allowed, as when a bank cuts a description mid-letter. */
function looksUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    const text = new TextDecoder("utf-8").decode(bytes);
    const broken = text.match(/\uFFFD/g)?.length ?? 0;
    const accented = text.match(/[^\x00-\x7F\uFFFD]/g)?.length ?? 0;
    return accented > 0 && accented >= broken;
  }
}

/**
 * Inspect the OFX header lines to find the declared CHARSET.
 * Returns a TextDecoder-compatible encoding name.
 */
export function detectEncoding(header: string): string {
  const charsetMatch = header.match(/^CHARSET:\s*(\S+)/im);
  const encodingMatch = header.match(/^ENCODING:\s*(\S+)/im);

  const charset = charsetMatch?.[1]?.toLowerCase();
  const encoding = encodingMatch?.[1]?.toLowerCase();

  // OFX 2.x is XML: its declaration carries the encoding, and XML defaults
  // to UTF-8 when it says nothing.
  const xml = header.match(/<\?xml[^>]*>/i);
  if (xml) {
    const declared = xml[0].match(/encoding\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (!declared || declared === "utf-8") return "utf-8";
    if (declared === "windows-1252" || declared === "iso-8859-1") return declared;
  }

  if (charset === "utf-8" || encoding === "utf-8") return "utf-8";
  if (charset === "1252" || charset === "windows-1252") return "windows-1252";
  if (charset === "8859-1" || charset === "iso-8859-1") return "iso-8859-1";
  if (encoding === "usascii" || encoding === "us-ascii") return "windows-1252";

  // Brazilian banks frequently lie or omit; windows-1252 is the safest
  // superset of ASCII for Latin Portuguese accents.
  return "windows-1252";
}

/**
 * Apply bank-specific text fixups after parsing.
 * Currently a passthrough — extension point for fase 2+ when concrete real-world
 * quirks surface.
 */
export function normalizeTransactionText(description: string): string {
  return description.replace(/\s+/g, " ").trim();
}
