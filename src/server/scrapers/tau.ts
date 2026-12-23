import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://www.tauventures.com/portfolio';
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// astro, rendered on the server: a card a company, carrying the sector the
// company is filed under and whether it has exited as attributes, which the
// page's own filters read, with the company's name as its heading and a link to
// the company's site, its label naming the stage the fund came in at ("Seed",
// "Series A"; "not listed" where it does not say). the links are tagged
// "?ref=tauventures.com", which is dropped. redrawn in october 2026 and again in
// december, when the card became a box around its link and no longer the link
// itself, and the label's wording changed.

const CARD = /(?=<div class="company-card\b)/;
const NAME = /<h2\b[^>]*>([\s\S]*?)<\/h2>/;
const HREF = /<a\b[^>]*\bhref="([^"]*)"/;
const CATEGORY = /\bdata-category="([^"]*)"/;
const EXITED = /\bdata-exited="([^"]*)"/;
// "Visit Alaffia Health website (opens in a new tab). Investment stage: Seed"
const STAGE = /\baria-label="[^"]*\bInvestment stage: ([^"]*)"/;
const UNLISTED = /^not listed$/i;
const REF = /\?ref=tauventures\.com$/;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&#0?38;|&amp;/g, '&');

const clean = (s: string) => unescape(s).replace(/\s+/g, ' ').trim();

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => clean(s).replace(/\s*,\s*/g, ' / ');

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const card of html.split(CARD).slice(1)) {
		const name = clean((card.match(NAME)?.[1] ?? '').replace(/<[^>]+>/g, ' '));
		if (!name || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const stage = tag(card.match(STAGE)?.[1] ?? '');
		const link = unescape(card.match(HREF)?.[1] ?? '').trim().replace(REF, '');
		companies.push({
			name,
			category: [
				tag(card.match(CATEGORY)?.[1] ?? ''),
				UNLISTED.test(stage) ? '' : stage,
				card.match(EXITED)?.[1] === 'true' ? 'Exited' : ''
			]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: /^https?:\/\//i.test(link) ? link : ''
		});
	}

	if (companies.length === 0) {
		throw new Error('tau: no companies on the portfolio page');
	}
	if (!companies.some((c) => c.url)) {
		throw new Error("tau: the cards' links to the companies' sites moved");
	}

	return companies;
}
