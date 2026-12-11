import { request } from 'node:https';
import type { ScrapedCompany } from './types';

const SITEMAP_URL = "https://www.insightpartners.com/sfcompany-sitemap.xml";
const UA = "portfolio-alert/1.0 (+https://portfolio-alert.com)";

// since the night of 2026-12-11 a security rule in front of the site answers
// anything that asks its rest api (/wp-json/) with a 403 page saying automated
// access is not authorized, so the list and the per-company details are no
// longer read there. the company pages are empty shells that fill themselves
// from that same api. what is left in the open, and what robots.txt points
// crawlers at, is wordpress's own rss feed of the companies — ten a page, the
// name and the fund's page for each — and the yoast sitemap of those pages.
// so the companies now come without their sectors and their own sites, and
// link to the fund's page instead.
//
// the feed is paged in the order the posts were made: hundreds of them share
// the moment they were imported, so paging by date (the default) lets the
// pages overlap and skip, as the api's did — 822 of 866 read on 2026-11-14.
// in id order the 87 pages gave all 869 of the sitemap's companies.
// (the first page answers "&paged=1" with a redirect to itself without it)
const feedUrl = (page: number) =>
  `https://www.insightpartners.com/feed/?post_type=sfcompany&orderby=ID&order=ASC${page > 1 ? `&paged=${page}` : ""}`;
const BATCH_SIZE = 4;
const MAX_PAGES = 200;
const BLOCKED = /Request blocked by Insight Partners security controls/;

const ITEM = /<item>\s*<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>\s*<link>([^<]+)<\/link>/g;
const LOC = /<loc>(https:\/\/www\.insightpartners\.com\/portfolio\/[^<]+)<\/loc>/g;

// a company renamed since it was stored is kept under the name it was stored
// as, so it is not taken for a new company: on 2026-11-13 the site took the
// former names out of its titles ("Anaconda (fka Continuum Analytics)" is now
// "Anaconda"), and the slugs kept them only now and then
const STORED_AS: Record<string, string> = {
  anaconda: "Anaconda (fka Continuum Analytics)",
  bluewhite: "Bluewhite (fka Blue White Robotics)",
  bonterra: "Bonterra (fka EveryAction)",
  "candy fanatics": "Candy Fanatics (fka Candy Digital)",
  class: "Class (fka ClassEDU)",
  coast: "Coast (FKA VayU)",
  corelight: "Corelight (fka Broala)",
  coreview: "CoreView (FKA 4ward365)",
  cotality: "Cotality (fka CoreLogic)",
  delinea: "Delinea (FKA ThycoticCentrify)",
  dotmatics: "Dotmatics (FKA Insightful Science GraphPad)",
  "echo ai": "Echo AI (fka Pathlight)",
  expresssteuer: "ExpressSteuer (fka Express Group)",
  facilityos: "FacilityOS (fka iLobby)",
  flovision: "Flovision (formerly FloWaste)",
  forta: "Forta (fka Montera)",
  glia: "Glia (fka SaleMove)",
  indrive: "InDrive (fka inDriver)",
  "iterative health": "Iterative Health (fka Iterative Scopes)",
  jit: "Jit (fka Cbrix)",
  "leal health": "Leal Health (fka TrialJectory)",
  marigold: "Marigold (fka Campaign Monitor)",
  "markt pilot": "Markt Pilot (aka MP)",
  "misfits market": "Misfits Market (fka Imperfect Foods)",
  "pdi technologies": "PDI Technologies (fka PDI Software)",
  plume: "Plume (fka Plume Design)",
  quantive: "Quantive (fka Gtmhub)",
  rhyme: "Rhyme (fka PriorAuthNow)",
  root: "Root (fka Slim.ai)",
  "saks global": "Saks Global (fka Saks Fifth Avenue)",
  seated: "Seated (fka Voco)",
  sensi: "Sensi (fka Clanz)",
  singlestore: "SingleStore (fka MemSQL)",
  sware: "Sware (fka BTR)",
  valence: "Valence (FKA Shift)",
  vela: "Vela (FKA SR Labs)",
  vetted: "Vetted (FKA Lustre)",
  y42: "y42 (fka datos intelligence)",
  yoom: "Yoom (fka Tetavi)",
  yubi: "Yubi (fka CredAvenue)",
};

// the titles come entity-encoded ("Weights &amp; Biases", "IZOIC&#8217;s")
const unescape = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");

// the body, or null for a page past the end of the feed (404)
function fetchText(url: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers: { "User-Agent": UA } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode === 200) return resolve(body);
        if (res.statusCode === 404) return resolve(null);
        // the dashboard should say what it is rather than show a bare status
        const refusal = BLOCKED.test(body)
          ? ", the site's security rule"
          : res.headers["cf-mitigated"]
            ? ", cloudflare's challenge"
            : "";
        reject(new Error(`Failed to fetch ${url}: ${res.statusCode}${refusal}`));
      });
    });
    req.setTimeout(30_000, () => req.destroy(new Error(`insight: ${url} did not answer in 30 s`)));
    req.on("error", reject);
    req.end();
  });
}

export async function scrape(): Promise<ScrapedCompany[]> {
  const sitemap = await fetchText(SITEMAP_URL);
  if (sitemap === null) throw new Error(`insight: ${SITEMAP_URL} is gone (404)`);
  const listed = new Set([...sitemap.matchAll(LOC)].map((m) => m[1]));

  // the fund's page of each company, and its name
  const names = new Map<string, string>();
  let ended = false;
  for (let page = 1; !ended && page <= MAX_PAGES; page += BATCH_SIZE) {
    const pages = Array.from({ length: BATCH_SIZE }, (_, k) => page + k);
    for (const feed of await Promise.all(pages.map((p) => fetchText(feedUrl(p))))) {
      if (feed === null) {
        ended = true;
        continue;
      }
      for (const [, title, link] of feed.matchAll(ITEM)) {
        names.set(link.trim(), unescape(title).replace(/\s+/g, " ").trim());
      }
    }
  }
  if (!ended) throw new Error(`insight: the feed did not end within ${MAX_PAGES} pages`);

  // a short read would only hide newcomers, but it says the paging has
  // slipped again, so it fails rather than pass for the whole portfolio
  const read = [...listed].filter((link) => names.has(link)).length;
  if (read < listed.size * 0.95) {
    throw new Error(`insight: the feed gave ${read} of the sitemap's ${listed.size} companies`);
  }

  const companies: ScrapedCompany[] = [];
  for (const [link, written] of names) {
    if (!written) continue;
    companies.push({
      name: STORED_AS[written.toLowerCase()] ?? written,
      category: "",
      url: link,
    });
  }
  return companies;
}
