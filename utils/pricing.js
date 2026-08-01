/**
 * Works out how many physical sheets a job needs and the price for it.
 *
 * Double-sided printing means 2 pages share 1 sheet, so sheets-per-copy
 * is half the page count (rounded up for an odd last page).
 * Single-sided means 1 sheet per page.
 */
function calculateOrder({ pages, copies, color_mode, sides, rate_bw, rate_color }) {
  const sheetsPerCopy = sides === 'double' ? Math.ceil(pages / 2) : pages;
  const sheetsTotal = sheetsPerCopy * copies;
  const rate = color_mode === 'color' ? rate_color : rate_bw;
  const amount = Math.round(sheetsTotal * rate * 100) / 100;
  return { sheetsPerCopy, sheetsTotal, amount };
}

module.exports = { calculateOrder };
