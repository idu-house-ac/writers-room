// Which letters the bytes of a text file stand for.

const decode = (label: string, bytes: Uint8Array, fatal = false) => new TextDecoder(label, { fatal, ignoreBOM: false }).decode(bytes);

/** UTF-16 without a mark at its beginning: in Western text every second byte is 0. */
function looksLikeUtf16(bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const n = Math.min(bytes.length, 2000) & ~1;
  let even = 0;
  let odd = 0;
  for (let i = 0; i < n; i += 2) {
    if (bytes[i] === 0) even++;
    if (bytes[i + 1] === 0) odd++;
  }
  if (n >= 4 && odd > n * 0.35 && even < n * 0.05) return 'utf-16le';
  return n >= 4 && even > n * 0.35 && odd < n * 0.05 ? 'utf-16be' : null;
}

/** An apostrophe of old Macs, read as Windows would: "donÕt". No language writes that. */
const MAC_APOSTROPHE = /\p{Ll}Õ\p{Ll}/u;

/** `guessed`: it is neither UTF-8 nor marked as anything else, so accents may be wrong. */
export function decodeText(bytes: Uint8Array): { text: string; guessed: boolean } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: decode('utf-16le', bytes), guessed: false };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: decode('utf-16be', bytes), guessed: false };
  const wide = looksLikeUtf16(bytes);
  if (wide) return { text: decode(wide, bytes), guessed: false };
  try {
    return { text: decode('utf-8', bytes, true), guessed: false };
  } catch {
    const windows = decode('windows-1252', bytes);
    return { text: MAC_APOSTROPHE.test(windows) ? decode('macintosh', bytes) : windows, guessed: true };
  }
}
