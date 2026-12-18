import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://www.seedcapital.dk/portfolio';
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// static webflow, the whole list in the html, rebuilt on 2026-12-17 (the old
// /our-family now redirects here). each company is an article naming it in a
// heading, with a line about it, a list of details — "Vertical:",
// "Status:", "Investment year:", "Founded:", "Founders:", "Investor:" — and a
// "Visit website" link. the status is "Active", "Exit", "IPO" or "Legacy"
// for the older book: the second and third are exits and are written as
// such, the last is kept as the fund writes it. the vertical, the status and
// the year the fund invested are kept as tags.
//
// the new page writes a few companies otherwise than the old one did, one
// under the name it has taken since; each is kept under the name it was
// stored as, so it is not taken for new.
const STORED_AS: Record<string, string> = {
	'blackbird coffee': 'Blackbird',
	'galecto (damora therapeutics)': 'Galecto',
	// firmafon renamed itself relatel
	relatel: 'Firmafon'
};

const ARTICLE = /<article class="sc-company">([\s\S]*?)<\/article>/g;
const NAME = /<h2 class="sc-company-name">([\s\S]*?)<\/h2>/;
const DETAIL = /<div class="sc-company-detail"><span>([^<]*)<\/span>\s*<p[^>]*>([\s\S]*?)<\/p>/g;
const SITE = /<a\b[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*\bclass="sv-company-visit"/;
const LEFT = /^(exit|ipo)$/i;
const YEAR = /\b(?:19|20)\d{2}\b/;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&amp;/g, '&');

const clean = (s: string) => unescape(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const [, article] of html.matchAll(ARTICLE)) {
		const written = clean(article.match(NAME)?.[1] ?? '');
		const name = STORED_AS[written.toLowerCase()] ?? written;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());

		const details = new Map(
			[...article.matchAll(DETAIL)].map(([, label, value]) => [clean(label).replace(/:$/, '').toLowerCase(), clean(value)])
		);
		const status = details.get('status') ?? '';
		const year = details.get('investment year')?.match(YEAR)?.[0];

		companies.push({
			name,
			category: [
				details.get('vertical') ?? '',
				LEFT.test(status) ? 'Exited' : /^active$/i.test(status) ? '' : status,
				year ? `Invested ${year}` : ''
			]
				.filter((tag, i, all) => tag && all.indexOf(tag) === i)
				.join(', '),
			url: article.match(SITE)?.[1] ?? ''
		});
	}

	if (companies.length === 0) {
		throw new Error('seedcapital: no companies on the portfolio page');
	}
	if (!companies.some((company) => company.url)) {
		throw new Error("seedcapital: the companies' website links moved");
	}

	return companies;
}
