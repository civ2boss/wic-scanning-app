import { load } from "cheerio";

const EXCLUDED_LINK_PATTERN =
  /removed|recent[\s_-]*changes|bulk[\s_-]*additions|simplified/i;
const FULL_APL_PATTERN = /full[\s_-]*apl|approved[\s_-]*product[\s_-]*list/i;

export function extractAPLUrlFromHtml(
  html: string,
  baseUrl: string = "https://nyswicvendors.com/upc-resources/",
): string {
  const $ = load(html);
  const candidates: Array<{ href: string; text: string }> = [];

  $("a").each((_, element) => {
    const href = $(element).attr("href")?.trim();
    if (!href) return;
    if (!/\.xlsx?(?:\?|$)/i.test(href) && !/\/excel/i.test(href)) return;

    const text = $(element).text().replace(/\s+/g, " ").trim();
    candidates.push({ href, text });
  });

  if (candidates.length === 0) {
    throw new Error("APL URL not found in external page content");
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

export async function findCurrentAPLUrl(): Promise<string> {
  const wicAPLWebsiteUrl = "https://nyswicvendors.com/upc-resources/";

  console.log("[DEBUG] findCurrentAPLUrl: Scraping external site directly", {
    url: wicAPLWebsiteUrl,
  });

  try {
    const controller = new AbortController();
    // 15 second timeout for the initial page load
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    const response = await fetch(wicAPLWebsiteUrl, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(
        `Failed to fetch APL website: ${response.status} ${response.statusText}`,
      );
    }

    const html = await response.text();
    const aplUrl = extractAPLUrlFromHtml(html, wicAPLWebsiteUrl);

    console.log("[DEBUG] findCurrentAPLUrl: Found URL", { aplUrl });
    return aplUrl;
  } catch (error) {
    console.error("[DEBUG] findCurrentAPLUrl failed:", error);
    throw error;
  }
}

export async function downloadAPLFile(url: string): Promise<ArrayBuffer> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000); // 60 second timeout for file download

    const response = await fetch(url, {
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      throw new Error(
        `Failed to download APL file: ${response.status} ${response.statusText}`,
      );
    }

    return await response.arrayBuffer();
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("File download timed out. Please try again.");
    }
    throw error;
  }
}
