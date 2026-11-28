/**
 * Remove location (GPS) metadata from a phone video before it's uploaded.
 *
 * iPhone and Android videos (MP4 / MOV) keep where they were filmed in the
 * `moov` box: a `©xyz` atom, a 3GPP `loci` atom, or an ISO 6709 string such as
 * "+37.7749-122.4194+012.000/" under com.apple.quicktime.location.ISO6709.
 * We read only the moov box, blank those out in place (same byte length, so
 * nothing else in the file moves) and stitch the file back together as a Blob —
 * the rest of the video is never loaded into memory.
 *
 * IMPORTANT: this function is also injected into the customer share page with
 * `stripVideoLocationSource()`, so it must stay self-contained (no imports,
 * no helpers outside its body, no TypeScript-only runtime features).
 */
export async function stripVideoLocation(file: File): Promise<File> {
  const MAX_MOOV = 64 * 1024 * 1024;
  const name = (file.name || "").toLowerCase();
  const type = (file.type || "").toLowerCase();
  const isMp4Family = /^video\/(mp4|quicktime|x-m4v|3gpp)/.test(type) || /\.(mp4|mov|m4v|3gp)$/.test(name);
  if (!isMp4Family || !file.size) return file;

  const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  const tag = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const read = async (start: number, end: number) => new Uint8Array(await file.slice(start, end).arrayBuffer());

  // Find the top-level moov box
  let off = 0;
  let moovStart = -1;
  let moovEnd = -1;
  for (let guard = 0; off + 8 <= file.size && guard < 10000; guard++) {
    const h = await read(off, Math.min(off + 16, file.size));
    let size = u32(h, 0);
    const t = tag(h, 4);
    if (size === 1 && h.length >= 16) size = u32(h, 8) * 4294967296 + u32(h, 12);
    else if (size === 0) size = file.size - off;
    if (size < 8) return file; // not a box structure we understand
    if (t === "moov") {
      moovStart = off;
      moovEnd = Math.min(off + size, file.size);
      break;
    }
    off += size;
  }
  if (moovStart < 0 || moovEnd - moovStart > MAX_MOOV) return file;

  const moov = await read(moovStart, moovEnd);
  let changed = false;

  // 1) Location atoms → turn into 'free' boxes with blank contents
  for (let i = 4; i + 4 <= moov.length; i++) {
    const isXyz = moov[i] === 0xa9 && moov[i + 1] === 0x78 && moov[i + 2] === 0x79 && moov[i + 3] === 0x7a; // ©xyz
    const isLoci = !isXyz && tag(moov, i) === "loci";
    if (!isXyz && !isLoci) continue;
    const size = u32(moov, i - 4);
    if (size < 8 || i - 4 + size > moov.length) continue;
    moov.set([0x66, 0x72, 0x65, 0x65], i); // "free"
    moov.fill(0, i + 4, i - 4 + size);
    changed = true;
  }

  // 2) ISO 6709 coordinate strings anywhere else (Apple keys, XMP) → blanked
  const isDigit = (c: number) => c >= 48 && c <= 57;
  const isSign = (c: number) => c === 43 || c === 45; // + -
  const digitsThen = (i: number, n: number) => {
    // n digits, then "." and at least 2 digits; returns index after, or -1
    for (let k = 0; k < n; k++) if (!isDigit(moov[i + k])) return -1;
    i += n;
    if (moov[i] !== 46) return -1;
    i++;
    let d = 0;
    while (i < moov.length && isDigit(moov[i])) {
      i++;
      d++;
    }
    return d >= 2 ? i : -1;
  };
  for (let i = 0; i + 12 < moov.length; i++) {
    if (!isSign(moov[i])) continue;
    const latEnd = digitsThen(i + 1, 2);
    if (latEnd < 0 || !isSign(moov[latEnd])) continue;
    let end = digitsThen(latEnd + 1, 3);
    if (end < 0) continue;
    if (isSign(moov[end])) {
      // optional altitude
      let j = end + 1;
      while (j < moov.length && (isDigit(moov[j]) || moov[j] === 46)) j++;
      if (j > end + 1) end = j;
    }
    if (moov[end] === 47) end++; // trailing "/"
    moov.fill(32, i, end); // blank it out (spaces) — same length, no coordinates left
    changed = true;
    i = end;
  }

  if (!changed) return file;
  const blob = new Blob([file.slice(0, moovStart), moov, file.slice(moovEnd)], { type: file.type });
  return new File([blob], file.name, { type: file.type, lastModified: file.lastModified });
}

/**
 * The function as browser JavaScript, for inline <script>s. The build may wrap
 * inner functions in `__name(fn, "name")` (keepNames) — define it as a no-op.
 */
export function stripVideoLocationSource(): string {
  return `var stripVideoLocation = (function () { var __name = function (f) { return f; }; return ${stripVideoLocation.toString()}; })();`;
}
