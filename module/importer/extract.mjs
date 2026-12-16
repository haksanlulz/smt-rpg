// pdf.js → word lists, in the shape demon-parse.mjs consumes: [x, y, word] triples,
// y growing downward, rounded to 0.1, each word's y at the top of its glyph box.
//
// Text engines tokenize differently, so the words this file produces are an estimate.
// Two mitigations: multi-word items are split with width-proportional x estimates (logged per
// page), and the whole import is gated on verifyDemons — counts, per-demon
// completeness, and four page anchors — so a systematically wrong extraction refuses
// to write anything rather than writing something plausible.
//
// Coordinate notes, each load-bearing:
//   * pdf.js y origin is bottom-left; the parse expects top-left. Flip against the
//     page's viewBox height.
//   * transform[5] is the baseline y, and the parse expects the glyph-box top. The
//     difference is not constant: it is the font size. A stat-block label row mixes a
//     6.56pt label with a 7.49pt value on one visual line, so their baselines sit
//     0.4pt apart where their tops align. Measured from the baseline, Math.round in
//     the label walk would put the row's CAPS labels before its values, and the
//     ALL-CAPS stop rule would break before reaching a single number. Unrotated text
//     therefore subtracts the font size (|transform[3]|) to give the top, to ~0.3pt.
//   * The p.42 Magatama table is printed rotated; rotated text carries its rotation
//     in transform[1]/[2] and is mapped below by swapping the advance axis. It is the
//     extraction's sharpest untested edge and its items are counted for the report.

const round1 = (v) => Math.round(v * 10) / 10;

// Foundry serves its bundled pdf.js build at scripts/pdfjs/ — the PDF journal page
// sheet iframes scripts/pdfjs/web/viewer.html from the same tree. Import the library
// module and point its worker at the sibling file. `getRoute` respects a configured
// route prefix; a bare absolute path would not.
export async function loadPdfjs() {
  const route = foundry.utils.getRoute("scripts/pdfjs/build/pdf.mjs");
  const lib = await import(route);
  lib.GlobalWorkerOptions.workerSrc = foundry.utils.getRoute("scripts/pdfjs/build/pdf.worker.mjs");
  return lib;
}

// Words for one pdf.js page, in the [x, y, word] shape above.
export async function pageWords(page) {
  const content = await page.getTextContent();
  const height = page.view[3] - page.view[1];
  const words = [];
  let splitItems = 0;
  let rotatedItems = 0;
  for (const item of content.items) {
    const str = item.str ?? "";
    if (!str.trim()) continue;
    const [a, b, , , e, f] = item.transform;
    const parts = str.split(/\s+/).filter(Boolean);

    // Rotated text (the p.42 Magatama table): the transform's cosine goes to zero and
    // the sine carries the direction. The reading axis becomes vertical in page
    // space, so the advance that splits a horizontal run across x splits a rotated
    // one across y — and x stays fixed, which is exactly what makes each Magatama a
    // column. b < 0 is clockwise: the run reads top-to-bottom from its origin (the
    // p.42 case), so a word's top is its start. b > 0 is counter-clockwise: the run
    // reads bottom-to-top from its origin, so a word's top is its end, the origin less
    // the advance up to the word's last character. Both are approximations of the
    // glyph boxes and both are counted. The downstream parse anchors on labels within
    // the same extraction, so consistency is what matters.
    const rotated = Math.abs(a) < 0.001 && Math.abs(b) > 0.001;
    if (rotated) {
      rotatedItems += 1;
      const x = e;
      const origin = height - f;
      const top = (start, end) => b < 0
        ? origin + item.width * (start / str.length)
        : origin - item.width * (end / str.length);
      if (parts.length === 1) {
        words.push([round1(x), round1(top(0, str.length)), parts[0]]);
        continue;
      }
      splitItems += 1;
      let cursor = 0;
      for (const part of parts) {
        const idx = str.indexOf(part, cursor);
        words.push([round1(x), round1(top(idx, idx + part.length)), part]);
        cursor = idx + part.length;
      }
      continue;
    }

    const x = e;
    const y = height - f - Math.abs(item.transform[3]);
    if (parts.length === 1) {
      words.push([round1(x), round1(y), parts[0]]);
      continue;
    }
    // A multi-word item: estimate each word's x by its character offset's share of
    // the item's width. Approximate by construction; counted so the report can say
    // how much of the page leaned on estimates.
    splitItems += 1;
    let cursor = 0;
    for (const part of parts) {
      const idx = str.indexOf(part, cursor);
      words.push([round1(x + item.width * (idx / str.length)), round1(y), part]);
      cursor = idx + part.length;
    }
  }
  return { words, splitItems, rotatedItems };
}

// The parsers read the first printing's index frame: printed page n at pdf index n + 2.
// The corrected printings (v1.1, v1.2) drop a page, so page n sits at n + 1. Each
// printing is placed by its own folios (the page number printed at the page foot),
// and the returned shift is how far the PDF runs behind the frame.
const FRAME_OFFSET = 2;
const FOLIO_PROBES = [40, 41, 126, 127, 200];
export async function detectPageShift(wordsAt, numPages) {
  for (const offset of [2, 1]) {
    let hits = 0;
    for (const printed of FOLIO_PROBES) {
      const idx = printed + offset;
      if (idx >= numPages) continue;
      const folio = String(printed).padStart(3, "0");
      if ((await wordsAt(idx)).some(w => w[2] === folio && w[1] > 600)) hits++;
    }
    if (hits >= 3) return FRAME_OFFSET - offset;
  }
  return null;
}

// Extract every frame index in `indices` from a loaded pdf.js document, reading each
// from the PDF page `shift` places earlier. `onProgress(done, total)` fires per page
// so the caller can keep a bar honest.
export async function extractPages(doc, indices, onProgress = () => {}, shift = 0, read = pageWords) {
  const pages = {};
  let splitTotal = 0;
  let rotatedTotal = 0;
  let done = 0;
  for (const idx of indices) {
    // pdf.js numbers pages from 1; the parse keys by 0-based frame index.
    const page = await doc.getPage(idx - shift + 1);
    const { words, splitItems, rotatedItems } = await read(page);
    pages[idx] = words;
    splitTotal += splitItems;
    rotatedTotal += rotatedItems;
    done += 1;
    onProgress(done, indices.length);
  }
  return { pages, splitTotal, rotatedTotal };
}

// Open a PDF, run `fn` on it, and destroy the loading task afterwards on success and
// failure alike, so a refused or failed import does not keep the parsed file and its
// worker alive.
export async function withPdfDocument(pdfjs, data, fn) {
  const task = pdfjs.getDocument({ data });
  try {
    return await fn(await task.promise);
  } finally {
    await task.destroy?.();
  }
}
