import { setImmediate } from "node:timers/promises";

type Box = { type: string; start: number; payload: number; end: number };
type ReadBoxes = (start: number, end: number, layout?: "file" | "udta") => Iterable<Box>;

const padding = ["free", "skip", "wide"];
// The movie tree may contain position-independent data and the two chunk offset
// tables. Other addressing schemes, including item and auxiliary offsets, are unsupported.
const containerChildren = new Map<string, readonly string[]>([
  ["moov", ["mvhd", "trak", "iods", "udta", "meta"]],
  ["trak", ["tkhd", "tref", "tapt", "edts", "mdia", "udta", "meta"]],
  ["edts", ["elst"]],
  ["tapt", ["clef", "prof", "enof"]],
  ["mdia", ["mdhd", "hdlr", "elng", "minf"]],
  ["minf", ["vmhd", "smhd", "nmhd", "gmhd", "hmhd", "hdlr", "dinf", "stbl"]],
  ["gmhd", ["gmin", "text", "tmcd"]],
  ["dinf", ["dref"]],
  ["stbl", ["stsd", "stts", "ctts", "cslg", "stsc", "stsz", "stz2", "stco", "co64",
    "stss", "stps", "stsh", "padb", "stdp", "sdtp", "sdep", "subs", "sbgp", "sgpd", "stsg"]],
  ["udta", ["meta", "cprt", "kind", "chpl", "loci", "XMP_", "Xtra", "albm", "auth",
    "date", "dscp", "gnre", "manu", "modl", "name", "titl", "yrrc", "swre"]],
  ["meta", ["hdlr", "mhdr", "keys", "ilst", "ctry", "lang"]],
]);
const metadataContainers = new Set(["edts", "tapt", "gmhd", "udta", "meta"]);
const sampleEntries = new Set([
  "avc1", "avc2", "avc3", "avc4", "hvc1", "hev1", "hvc2", "hev2", "av01", "vp08", "vp09",
  "mp4v", "s263", "jpeg", "mjp2", "dvh1", "dvhe", "dva1", "dvav", "vvc1", "vvi1",
  "apch", "apcn", "apcs", "apco", "ap4h", "ap4x",
  "mp4a", "ac-3", "ec-3", "ac-4", "alac", "Opus", "fLaC", "mp3 ", ".mp3", "lpcm",
  "sowt", "twos", "in24", "in32", "fl32", "fl64", "ima4", "ulaw", "alaw", "samr", "sawb",
  "text", "tx3g", "wvtt", "stpp", "c608", "c708", "tmcd", "mett", "metx", "mebx", "gpmd",
]);
const uint32Max = 0xffff_ffff;

class UnsupportedMp4 extends Error {}

function requireSupported(condition: unknown): asserts condition {
  if (!condition) throw new UnsupportedMp4();
}

function boxReader(view: DataView): ReadBoxes {
  // Bound metadata work even if untrusted input consists mostly of tiny boxes.
  let remainingBoxes = 16_384;
  return function* (start, end, layout) {
    while (start < end) {
      requireSupported(remainingBoxes-- > 0);
      if (layout === "udta" && end - start === 4 && view.getUint32(start) === 0) return;
      requireSupported(end - start >= 8);
      const size32 = view.getUint32(start);
      const type = String.fromCharCode(
        view.getUint8(start + 4), view.getUint8(start + 5),
        view.getUint8(start + 6), view.getUint8(start + 7),
      );
      const headerSize = size32 === 1 ? 16 : 8;
      let size = size32;
      if (size32 === 0) {
        requireSupported(layout === "file");
        size = end - start;
      } else if (size32 === 1) {
        requireSupported(end - start >= headerSize);
        const largeSize = view.getBigUint64(start + 8);
        requireSupported(largeSize <= BigInt(end - start));
        size = Number(largeSize);
      }
      requireSupported(size >= headerSize && size <= end - start);
      yield { type, start, payload: start + headerSize, end: start + size };
      start += size;
    }
  };
}

function oneBox(boxes: Box[], ...types: string[]): Box {
  const matches = boxes.filter((box) => types.includes(box.type));
  requireSupported(matches.length === 1);
  return matches[0];
}

function chunkTables(view: DataView, readBoxes: ReadBoxes, movie: Box): Box[] {
  function children(parent: Box): Box[] {
    const allowed = containerChildren.get(parent.type);
    requireSupported(allowed);
    let start = parent.payload;
    // ISO meta is a full box. QuickTime meta starts directly with child boxes.
    if (parent.type === "meta" && parent.end - start >= 4 && view.getUint32(start) === 0) start += 4;
    const boxes = [...readBoxes(start, parent.end, parent.type === "udta" ? "udta" : undefined)];
    for (const child of boxes) {
      requireSupported(allowed.includes(child.type) || padding.includes(child.type) ||
        (parent.type === "udta" && child.type.startsWith("©")));
      if (metadataContainers.has(child.type)) children(child);
    }
    return boxes;
  }

  function entries(box: Box): Box[] {
    requireSupported(box.end - box.payload >= 8 && view.getUint32(box.payload) === 0);
    const entries = [...readBoxes(box.payload + 8, box.end)];
    requireSupported(entries.length === view.getUint32(box.payload + 4));
    return entries;
  }

  const movieChildren = children(movie);
  oneBox(movieChildren, "mvhd");
  return movieChildren.filter((box) => box.type === "trak").map((track) => {
    const media = oneBox(children(track), "mdia");
    const mediaInfo = children(oneBox(children(media), "minf"));
    const references = entries(oneBox(children(oneBox(mediaInfo, "dinf")), "dref"));
    requireSupported(references.length > 0 && references.every(({ type, payload, end }) =>
      (type === "url " || type === "alis") && end - payload === 4 && view.getUint32(payload) === 1));
    const sampleTable = children(oneBox(mediaInfo, "stbl"));
    for (const entry of entries(oneBox(sampleTable, "stsd"))) {
      requireSupported(sampleEntries.has(entry.type) && entry.end - entry.payload >= 8);
      const reference = view.getUint16(entry.payload + 6);
      requireSupported(reference > 0 && reference <= references.length);
    }
    return oneBox(sampleTable, "stco", "co64");
  });
}

function containsMediaOffset(media: Box[], offset: number): boolean {
  let low = 0;
  let high = media.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const box = media[mid];
    if (offset < box.payload) high = mid;
    else if (offset >= box.end) low = mid + 1;
    else return true;
  }
  return false;
}

/** Move the movie box and change only the offsets into media that moves with it. */
export async function relocateMp4Moov(bytes: Uint8Array, signal?: AbortSignal): Promise<Buffer | undefined> {
  await setImmediate(undefined, { signal });
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const readBoxes = boxReader(view);
    const top = [...readBoxes(0, bytes.byteLength, "file")];
    requireSupported(top[0]?.type === "ftyp" &&
      top.slice(1).every((box) => box.type === "mdat" || box.type === "moov" ||
        box.type === "pdin" || padding.includes(box.type)));
    const movie = oneBox(top, "moov");
    const media = top.filter((box) => box.type === "mdat");
    const insertion = media[0]?.start;
    requireSupported(insertion !== undefined && insertion < movie.start);
    const tables = chunkTables(view, readBoxes, movie);
    requireSupported(tables.length > 0);

    const movieSize = movie.end - movie.start;
    const movieExtendsToEnd = view.getUint32(movie.start) === 0;
    requireSupported(!movieExtendsToEnd || movieSize <= uint32Max);
    const index = Buffer.from(bytes.subarray(movie.start, movie.end));
    if (movieExtendsToEnd) index.writeUInt32BE(movieSize, 0);

    for (const { type, payload, end } of tables) {
      const width = type === "stco" ? 4 : 8;
      requireSupported(end - payload >= 8 && view.getUint32(payload) === 0);
      const count = view.getUint32(payload + 4);
      requireSupported(end - payload === 8 + count * width);
      for (let entry = 0; entry < count; entry++) {
        if (entry > 0 && entry % 65_536 === 0) await setImmediate(undefined, { signal });
        const at = payload + 8 + entry * width;
        const offset = width === 4 ? view.getUint32(at) : Number(view.getBigUint64(at));
        requireSupported(containsMediaOffset(media, offset));
        // Media after the old movie box stays at its original position.
        if (offset >= movie.end) continue;
        const relocated = offset + movieSize;
        if (width === 4) {
          requireSupported(relocated <= uint32Max);
          index.writeUInt32BE(relocated, at - movie.start);
        } else {
          index.writeBigUInt64BE(BigInt(relocated), at - movie.start);
        }
      }
    }

    const output = Buffer.allocUnsafe(bytes.byteLength);
    output.set(index, insertion);
    const segments = [
      { start: 0, end: insertion, shift: 0 },
      { start: insertion, end: movie.start, shift: movieSize },
      { start: movie.end, end: bytes.byteLength, shift: 0 },
    ];
    const copyChunk = 16 * 1024 * 1024;
    for (const { start, end, shift } of segments) {
      for (let at = start; at < end; at += copyChunk) {
        output.set(bytes.subarray(at, Math.min(at + copyChunk, end)), at + shift);
        if (at + copyChunk < end) await setImmediate(undefined, { signal });
      }
    }
    signal?.throwIfAborted();
    return output;
  } catch (error) {
    if (error instanceof UnsupportedMp4 || error instanceof RangeError) return undefined;
    throw error;
  }
}
