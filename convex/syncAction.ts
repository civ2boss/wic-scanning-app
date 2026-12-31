"use node";

import { read, utils } from "xlsx";
import { api } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { normalizeUpc } from "./lib/upc";

const NYS_WIC_APL_PAGE = "https://nyswicvendors.com/upc-resources/";
const NYS_WIC_BASE_URL = "https://nyswicvendors.com";

const PAGE_FETCH_TIMEOUT_MS = 30_000;
const FILE_FETCH_TIMEOUT_MS = 120_000;
const UPSERT_BATCH_SIZE = 200;
const PURGE_BATCH_SIZE = 250;

const EXCLUDED_LINK_PATTERN =
  /removed|recent[\s_-]*changes|bulk[\s_-]*additions|simplified/i;
const FULL_APL_PATTERN = /full[\s_-]*apl|approved[\s_-]*product[\s_-]*list/i;

export interface ParsedAplProduct {
  upc: string;
  categoryDescription: string;
  subCategoryDescription: string;
  brandName: string;
  foodDescription: string;
  packageSize: string;
  uom: string;
}

export function extractAplExcelUrl(
  html: string,
  baseUrl: string = NYS_WIC_BASE_URL,
): string {
  const linkRegex =
    /<a\b[^>]*href=["']([^"']+\.xlsx?(?:\?[^"']*)?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const candidates: Array<{ href: string; text: string }> = [];
  let match: RegExpExecArray | null = linkRegex.exec(html);

  while (match !== null) {
    candidates.push({
      href: match[1].trim(),
      text: match[2]
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    });
    match = linkRegex.exec(html);
  }

  if (candidates.length === 0) {
    throw new Error("Could not find APL Excel link on NYS WIC vendor page");
  }

  const eligible = candidates.filter(
    (c) => !EXCLUDED_LINK_PATTERN.test(`${c.text} ${c.href}`),
  );

  const chosen =
    eligible.find((c) => FULL_APL_PATTERN.test(`${c.text} ${c.href}`)) ||
    eligible.find((c) => /\bapl\b|apl/i.test(`${c.text} ${c.href}`)) ||
    eligible[0] ||
    candidates[0];

  return chosen.href.startsWith("http")
    ? chosen.href
    : new URL(chosen.href, baseUrl).toString();
}

export function parseAplWorkbook(arrayBuffer: ArrayBuffer): ParsedAplProduct[] {
  const workbook = read(arrayBuffer, { type: "array", dense: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error("NYS APL Excel workbook contains no worksheets");
  }

  const worksheet = workbook.Sheets[sheetName];
  const rawData = utils.sheet_to_json(worksheet, { header: 1 }) as unknown[][];

  let headerRowIndex = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(20, rawData.length); i++) {
    const row = rawData[i];
    if (!Array.isArray(row)) continue;
    const rowStr = row.map((c) => String(c || "").toLowerCase()).join(" ");
    if (
      rowStr.includes("upc") ||
      rowStr.includes("plu") ||
      (rowStr.includes("category") && rowStr.includes("description"))
    ) {
      headerRowIndex = i;
      headers = row.map((c) => String(c || "").trim());
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error("Could not find header row in NYS APL Excel file");
  }

  const findCol = (patterns: string[], exclude: string[] = []) => {
    for (const pattern of patterns) {
      const exactIdx = headers.findIndex(
        (h) => h.toLowerCase() === pattern.toLowerCase(),
      );
      if (exactIdx !== -1) return exactIdx;
    }

    return headers.findIndex((h) => {
      const lower = h.toLowerCase();
      if (exclude.some((ex) => lower.includes(ex))) return false;
      return patterns.some((p) => lower.includes(p));
    });
  };

  const upcIdx = findCol(["upc/plu number", "upc/plu", "upc", "plu"]);
  if (upcIdx === -1) {
    throw new Error(
      `Could not find UPC/PLU column in NYS APL Excel file. Headers: ${headers.join(", ")}`,
    );
  }

  const catIdx = findCol(["category description", "category"], ["sub"]);
  const subIdx = findCol([
    "sub-category description",
    "sub-category",
    "subcategory",
    "sub category",
  ]);
  const brandIdx = findCol(["brand name", "brand"]);
  const foodIdx = findCol(["food description", "food", "item description"]);
  const sizeIdx = findCol(["package size", "size"]);
  const uomIdx = findCol([
    "unit of measure (uom)",
    "uom",
    "unit of measure",
    "unit",
  ]);

  const deduped = new Map<string, ParsedAplProduct>();

  for (const row of rawData.slice(headerRowIndex + 1)) {
    if (!Array.isArray(row)) continue;
    const upc = normalizeUpc(row[upcIdx] as string | number | undefined);
    if (!upc) continue;

    deduped.set(upc, {
      upc,
      categoryDescription:
        catIdx !== -1 ? String(row[catIdx] || "").trim() : "",
      subCategoryDescription:
        subIdx !== -1 ? String(row[subIdx] || "").trim() : "",
      brandName: brandIdx !== -1 ? String(row[brandIdx] || "").trim() : "",
      foodDescription: foodIdx !== -1 ? String(row[foodIdx] || "").trim() : "",
      packageSize: sizeIdx !== -1 ? String(row[sizeIdx] || "").trim() : "",
      uom: uomIdx !== -1 ? String(row[uomIdx] || "").trim() : "",
    });
  }

  const products = Array.from(deduped.values());
  if (products.length === 0) {
    throw new Error("Parsed 0 products from NYS APL Excel file");
  }

  return products;
}

export const syncFromNysApl = internalAction({
  args: {},
  handler: async (ctx) => {
    const pageResponse = await fetch(NYS_WIC_APL_PAGE, {
      signal: AbortSignal.timeout(PAGE_FETCH_TIMEOUT_MS),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; WicScanningApp/1.0; +https://wic-scanning-app.vercel.app)",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });
    if (!pageResponse.ok) {
      throw new Error(
        `Failed to fetch NYS WIC APL page: ${pageResponse.status}`,
      );
    }

    const html = await pageResponse.text();
    const excelUrl = extractAplExcelUrl(html);
    console.log(`syncFromNysApl: downloading ${excelUrl}`);

    const fileResponse = await fetch(excelUrl, {
      signal: AbortSignal.timeout(FILE_FETCH_TIMEOUT_MS),
    });
    if (!fileResponse.ok) {
      throw new Error(
        `Failed to download APL Excel file: ${fileResponse.status}`,
      );
    }

    const arrayBuffer = await fileResponse.arrayBuffer();
    const products = parseAplWorkbook(arrayBuffer);
    console.log(
      `syncFromNysApl: parsed ${products.length} unique products from ${excelUrl}`,
    );

    const syncTimestamp = Date.now();
    for (let i = 0; i < products.length; i += UPSERT_BATCH_SIZE) {
      const batch = products.slice(i, i + UPSERT_BATCH_SIZE);
      await ctx.runMutation(api.sync.bulkUpsertProducts, {
        products: batch,
        syncTimestamp,
      });
    }

    let isDone = false;
    let purgedCount = 0;
    while (!isDone) {
      const purgeRes: {
        deletedCount: number;
        continueCursor: string | null;
        isDone: boolean;
      } = await ctx.runMutation(api.sync.purgeStaleProducts, {
        syncTimestamp,
        batchSize: PURGE_BATCH_SIZE,
      });
      purgedCount += purgeRes.deletedCount;
      isDone = purgeRes.isDone;
    }

    await ctx.runMutation(api.sync.updateSyncMetadata, {
      totalProducts: products.length,
      syncTimestamp,
      sourceUrl: excelUrl,
    });

    console.log(
      `syncFromNysApl: completed (${products.length} active, ${purgedCount} purged)`,
    );

    return {
      success: true,
      totalProducts: products.length,
      purgedCount,
      sourceUrl: excelUrl,
    };
  },
});
