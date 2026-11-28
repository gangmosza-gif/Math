// Pages may have their own size (a landscape table inside a portrait report, like Canva's mixed pages).
// A page without `width` uses the design's size — every design saved before this keeps working unchanged.
// page: { width?, height?, mm? }  ·  design: { width, height, mm }

/** { width, height, mm } of one page. */
export function pageDims(design, page) {
  if (page && page.width && page.height) return { width: page.width, height: page.height, mm: page.mm || null };
  return { width: design.width, height: design.height, mm: design.mm || null };
}

/**
 * The design as seen by one page: same object fields, but width/height/mm of that page. Export and render
 * code written for "the design size" works per page through this (pages array is shared, not copied).
 */
export function forPage(design, page) {
  if (!page || !page.width || !page.height) return design;
  if (page.width === design.width && page.height === design.height) return design;
  return { ...design, width: page.width, height: page.height, mm: page.mm || null };
}

/** True when the given pages do not all have the same size. */
export function mixedSizes(design, pages = design.pages) {
  return new Set(pages.map((p) => { const d = pageDims(design, p); return `${d.width}x${d.height}`; })).size > 1;
}

/** Set a page's size; a size equal to the design's is stored as "no override". */
export function setPageDims(design, page, width, height, mm) {
  if (width === design.width && height === design.height && JSON.stringify(mm || null) === JSON.stringify(design.mm || null)) {
    delete page.width; delete page.height; delete page.mm;
  } else {
    page.width = width; page.height = height;
    if (mm) page.mm = mm; else delete page.mm;
  }
}

/** Short label: "A4 แนวตั้ง 210×297 มม." style text for menus and toasts. */
export function dimsLabel(d) {
  return d.mm ? `${d.mm[0]} × ${d.mm[1]} มม.` : `${d.width} × ${d.height} px`;
}
