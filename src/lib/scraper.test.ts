import { describe, expect, it } from "vitest";
import { utils, write } from "xlsx";
import { extractAplExcelUrl, parseAplWorkbook } from "../../convex/syncAction";
import { extractAPLUrlFromHtml } from "./scraper";

const SAMPLE_NYS_WIC_HTML = `
  <html>
    <body>
      <a href="https://nyswicvendors.com/wp-content/uploads/2026/04/Food-items-removed-from-the-APL.xlsx">Food items removed from APL</a>
      <a href="https://nyswicvendors.com/wp-content/uploads/2026/12/Recent-Changes-DEC-24-2026-for-posting.xlsx">Recent Changes DEC 24 2026 (Excel)</a>
      <a href="https://nyswicvendors.com/wp-content/uploads/2026/12/Full-APL-DEC-24-2026.pdf">Full APL DEC 24 2026</a>
      <a href="https://nyswicvendors.com/wp-content/uploads/2026/12/Full-APL-DEC-24-2026-for-posting.xlsx">Full APL DEC 24 2026 (Excel)</a>
      <a href="https://nyswicvendors.com/wp-content/uploads/2018/06/Simplified-PLU-List.xlsx">Simplified Produce PLU List (Excel)</a>
    </body>
  </html>
`;

describe("APL Excel URL extraction", () => {
  it("extracts Full APL Excel URL even when removed/recent-changes spreadsheets appear earlier", () => {
    const expected =
      "https://nyswicvendors.com/wp-content/uploads/2026/12/Full-APL-DEC-24-2026-for-posting.xlsx";

    expect(extractAPLUrlFromHtml(SAMPLE_NYS_WIC_HTML)).toBe(expected);
    expect(extractAplExcelUrl(SAMPLE_NYS_WIC_HTML)).toBe(expected);
  });

  it("resolves relative Excel URLs against base URL", () => {
    const html = `<a href="/wp-content/uploads/2026/12/Full-APL-DEC-24-2026.xlsx">Full APL (Excel)</a>`;
    const expected =
      "https://nyswicvendors.com/wp-content/uploads/2026/12/Full-APL-DEC-24-2026.xlsx";

    expect(extractAPLUrlFromHtml(html)).toBe(expected);
    expect(extractAplExcelUrl(html)).toBe(expected);
  });

  it("throws when no Excel links exist", () => {
    const html = `<a href="/guide.pdf">Guide</a>`;

    expect(() => extractAPLUrlFromHtml(html)).toThrow(
      "APL URL not found in external page content",
    );
    expect(() => extractAplExcelUrl(html)).toThrow(
      "Could not find APL Excel link on NYS WIC vendor page",
    );
  });
});

describe("parseAplWorkbook (Convex Node action parser)", () => {
  function buildWorkbookBuffer(rows: unknown[][]): ArrayBuffer {
    const wb = utils.book_new();
    const ws = utils.aoa_to_sheet(rows);
    utils.book_append_sheet(wb, ws, "Sheet1");
    const output = write(wb, {
      type: "array",
      bookType: "xlsx",
    }) as ArrayBuffer;
    return output;
  }

  it("parses NYS WIC APL workbook with preamble rows, normalizes UPCs, and deduplicates", () => {
    const buf = buildWorkbookBuffer([
      ["", "NY State WIC Full APL", "", "", "", "Valid as of 12/24/2026"],
      ["", "This list is updated on an ongoing basis."],
      [],
      [
        "UPC/PLU Number",
        "Category Description",
        "Sub-Category Description",
        "Brand Name",
        "Food Description",
        "Package Size",
        "Unit of Measure (UOM)",
      ],
      [
        "653341551191",
        "Cheese or Tofu",
        "Cheese",
        "1000 Islands",
        "1000 Islands Cheddar 8oz",
        8,
        "OZ ",
      ],
      [
        "0036514237175",
        "Cheese or Tofu",
        "Cheese",
        "BrandA",
        "Duplicate 13-digit UPC",
        8,
        "OZ",
      ],
      [
        "36514237175",
        "Cheese or Tofu",
        "Cheese",
        "BrandA",
        "Canonical 12-digit UPC",
        8,
        "OZ",
      ],
      [
        "4011",
        "Fruits and Vegetables Cash Value Benefit",
        "Fresh",
        "Not Available",
        "Bananas",
        1,
        "LB",
      ],
    ]);

    const products = parseAplWorkbook(buf);
    expect(products).toHaveLength(3);
    expect(products[0]).toEqual({
      upc: "653341551191",
      categoryDescription: "Cheese or Tofu",
      subCategoryDescription: "Cheese",
      brandName: "1000 Islands",
      foodDescription: "1000 Islands Cheddar 8oz",
      packageSize: "8",
      uom: "OZ",
    });
    expect(products[1].upc).toBe("036514237175");
    expect(products[1].foodDescription).toBe("Canonical 12-digit UPC");
    expect(products[2].upc).toBe("4011");
  });

  it("throws when UPC/PLU column is missing", () => {
    const buf = buildWorkbookBuffer([
      ["Category Description", "Food Description"],
      ["Milk", "Whole Milk"],
    ]);

    expect(() => parseAplWorkbook(buf)).toThrow(
      "Could not find UPC/PLU column in NYS APL Excel file",
    );
  });
});
