import type { ScrapedCompany } from './types';

const BASE_URL = 'https://www.goldengate.vc';
const PAGE_URL = `${BASE_URL}/portfolio`;
const BATCH_SIZE = 10;
const MAX_PAGES = 20;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// webflow, redesigned (first seen on 2026-12-04): the portfolio page is a
// collection list of flip cards, a hundred to a page, with webflow's own
// pagination ("?e462d0db_page=2", the prefix the list's id) where the sitemap
// used to name the companies off the list's end. each card carries the
// company's page here (data-gg-slug), its name, the countries and industries
// the fund files it under, and a status field: "IPO", "Exit", or "Closed"
// for one shut. the company's page is the only place its own site is given,
// as a link written out ("infinity.inc"), so those pages are fetched in
// batches; one that will not load leaves its company linking to that page. a
// closed company folded rather than exited, so it is kept only as the word.

const CARD = /(?=<div\b[^>]*\bdata-gg-slug=")/;
const SLUG = /^<div\b[^>]*\bdata-gg-slug="([^"]+)"/;
const NAME = /\bdata-gg-field="front-name"[^>]*>([\s\S]*?)<\/div>/;
const COUNTRY = /\bdata-gg-field="country"[^>]*>([\s\S]*?)<\/div>/g;
const INDUSTRY = /\bdata-gg-field="industry"[^>]*>([\s\S]*?)<\/div>/;
const STATUS = /\bdata-gg-field="status"[^>]*>([\s\S]*?)<\/div>/;
const NEXT = /<a\b[^>]*\bhref="\?([\w-]+_page=\d+)"[^>]*\bclass="[^"]*\bw-pagination-next\b/;
const LINK = /<a\b[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
const OWN_SITE = /^https?:\/\/(?:[\w-]+\.)*goldengate\.vc\b/i;
// the address, written out as the text of its own link
const WRITTEN_OUT = /^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&amp;/g, '&');

const clean = (s: string) => unescape(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => clean(s).replace(/\s*,\s*/g, ' / ');

async function fetchText(url: string): Promise<string> {
	const resp = await fetch(url, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${url}: ${resp.status}`);
	}
	return resp.text();
}

// "IPO" -> ["IPO", "Exited"]; a closed company only says so
function statusOf(status: string): string[] {
	if (/^ipo\b/i.test(status)) return ['IPO', 'Exited'];
	if (/^exit/i.test(status)) return ['Exited'];
	if (/^closed\b/i.test(status)) return ['Closed'];
	return [];
}

// the first link off the fund's site whose text is its own address
function siteOf(page: string): string {
	for (const [, href, text] of page.matchAll(LINK)) {
		if (!OWN_SITE.test(href) && WRITTEN_OUT.test(clean(text))) return unescape(href);
	}
	return '';
}

interface Listed {
	slug: string;
	name: string;
	category: string[];
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const listed = new Map<string, Listed>();
	let url = PAGE_URL;
	for (let n = 0; n < MAX_PAGES; n++) {
		const html = await fetchText(url);
		for (const card of html.split(CARD).slice(1)) {
			const slug = card.match(SLUG)?.[1];
			const name = clean(card.match(NAME)?.[1] ?? '');
			if (!slug || !name || listed.has(slug)) continue;
			const industries = clean(card.match(INDUSTRY)?.[1] ?? '')
				.split(/\s*,\s*/)
				.map(tag);
			const countries = [...card.matchAll(COUNTRY)].map((m) => tag(m[1]));
			listed.set(slug, {
				slug,
				name,
				category: [...industries, ...countries, ...statusOf(clean(card.match(STATUS)?.[1] ?? ''))]
			});
		}
		const next = html.match(NEXT)?.[1];
		if (!next) break;
		url = `${PAGE_URL}?${next}`;
	}

	if (listed.size === 0) {
		throw new Error('goldengate: no companies on the portfolio page');
	}

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	const cards = [...listed.values()];
	let withSite = 0;
	for (let i = 0; i < cards.length; i += BATCH_SIZE) {
		const batch = cards.slice(i, i + BATCH_SIZE);
		const pages = await Promise.all(
			batch.map(({ slug }) => fetchText(`${PAGE_URL}/${slug}`).catch(() => ''))
		);
		batch.forEach(({ slug, name, category }, j) => {
			if (STEALTH.test(name) || seen.has(name.toLowerCase())) return;
			seen.add(name.toLowerCase());
			const site = siteOf(pages[j]);
			if (site) withSite++;
			companies.push({
				name,
				category: category.filter((t, k, all) => t && all.indexOf(t) === k).join(', '),
				url: site || `${PAGE_URL}/${slug}`
			});
		});
	}

	// without the company pages every company would link its page here
	if (withSite === 0) {
		throw new Error("goldengate: no company page gave its site — the pages' markup moved");
	}

	return companies;
}
