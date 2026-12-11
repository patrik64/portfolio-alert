import type { ScrapedCompany } from './types';

const PAGE_URL = "https://www.g2vp.com/portfolio";
// g2 used to turn away anything that called itself a browser without being
// one, so this scraper says plainly what it is
const UA = "portfolio-alert/1.0 (+https://portfolio-alert.com)";

// next.js since 2026-12-10, in place of the webflow collection list: the
// portfolio is a grid of tiles, one per company, each a link to the company's
// own site labelled "<name>: open website", with "Acquired by …" or "IPO"
// under the logo of one the fund is out of. the industries the old list named
// are gone. a company without a site of its own (luminar) is a tile of line
// art labelled with its bare name, linking back into the grid. the logo
// marquee above the grid is the partners' prior investments at kleiner
// perkins — another firm's deals, published as pictures without links — so it
// is left where it is.
//
// the tiles write a few companies in full where the old list shortened them;
// each is kept under the name it was stored as, so it is not taken for new.
const STORED_AS: Record<string, string> = {
  "antora energy": "Antora",
  "cast ai": "Cast.ai",
  "vast data": "VAST",
};

const TILE = /<a class="tile"[^>]*>[\s\S]*?<\/a>/g;
const LABEL = /\baria-label="([^"]+)"/;
const SITE = /\bhref="(https?:\/\/[^"]+)"/;
const STATUS = /class="tl-st"[^>]*>([^<]*)</;

const text = (s: string) =>
  s
    .replace(/&#0?38;|&amp;/g, "&")
    .replace(/&#0?39;|&#8217;|&#x27;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// "Acquired by Schneider Electric" -> "Acquired"; "IPO" -> "IPO"
function outOf(status: string): string {
  if (/^acquired\b/i.test(status)) return "Acquired";
  if (/^ipo\b/i.test(status)) return "IPO";
  return status;
}

export async function scrape(): Promise<ScrapedCompany[]> {
  const resp = await fetch(PAGE_URL, { headers: { "User-Agent": UA } });
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
  }
  const html = await resp.text();

  const companies: ScrapedCompany[] = [];
  const seen = new Set<string>();
  for (const [tile] of html.matchAll(TILE)) {
    const written = text(tile.match(LABEL)?.[1] ?? "").replace(/:\s*open website$/i, "");
    if (!written || seen.has(written.toLowerCase())) continue;
    seen.add(written.toLowerCase());
    companies.push({
      name: STORED_AS[written.toLowerCase()] ?? written,
      category: outOf(text(tile.match(STATUS)?.[1] ?? "")),
      url: tile.match(SITE)?.[1] ?? "",
    });
  }

  if (companies.length === 0) {
    throw new Error("g2: no companies in the portfolio grid");
  }
  if (!companies.some((company) => company.url)) {
    throw new Error("g2: the portfolio tiles' website links moved");
  }

  return companies;
}
