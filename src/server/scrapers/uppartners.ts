import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://up.partners/portfolio';
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// webflow since 2026-12-14, in place of the wordpress page at /companies/ (a
// 404 from 2026-12-12, then a redirect here). every company is an item
// tagged with the stages the fund files it under ("Early, Alliance", or
// "Public & Acquired" for one it is out of), its name written out under the
// picture, and a dialog holding a sentence about it, a list of facts
// (Founded, Backed since, Stage invested, Current stage) and a "Website"
// button. the old page named no one, so the old scraper guessed names from
// the sentences and the logo files; this one names them as the fund does.
// the stages, the year the fund came in and an exit are kept as tags.
//
// the guesses were often the short form of a name the page now writes out;
// each is kept under the name it was stored as, so it is not taken for new.
const STORED_AS: Record<string, string> = {
	'axiom space': 'Axiom',
	// lula delivery, renamed lula commerce, with a new site
	'lula commerce': 'Lula',
	'point one navigation': 'Point One',
	'range energy': 'Range',
	'sun day carwash': 'Sun Day',
	voyant: 'Voyant Photonics'
};

const ITEM = /(?=<div\b[^>]*\bdata-portfolio-item-filter-labels=")/;
const LABELS = /^<div\b[^>]*\bdata-portfolio-item-filter-labels="([^"]*)"/;
const NAME = /class="portfolio-item__main-bottom">\s*<div\b[^>]*>([\s\S]*?)<\/div>/;
const FACT = /__label">([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/g;
const SITE = /<a\b[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*\bclass="button\b/;
const OUT = 'public & acquired';

const unescape = (s: string) =>
	s
		.replace(/&#x27;|&#0?39;|&#8217;|&apos;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&#0?38;|&amp;/g, '&');

const clean = (s: string) => unescape(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const item of html.split(ITEM).slice(1)) {
		const written = clean(item.match(NAME)?.[1] ?? '');
		const name = STORED_AS[written.toLowerCase()] ?? written;
		if (!name || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());

		const facts = new Map([...item.matchAll(FACT)].map(([, label, value]) => [clean(label), clean(value)]));
		const tags = clean(item.match(LABELS)?.[1] ?? '')
			.split(',')
			.map((label) => label.trim())
			.filter((label) => label && label.toLowerCase() !== OUT);
		const since = facts.get('Backed since')?.match(/\b(?:19|20)\d{2}\b/)?.[0];
		if (since) tags.push(`Invested ${since}`);
		const now = facts.get('Current stage') ?? '';
		if (/^public\b/i.test(now)) tags.push('IPO');
		else if (/^acquired\b/i.test(now)) tags.push('Acquired');

		companies.push({ name, category: tags.join(', '), url: item.match(SITE)?.[1] ?? '' });
	}

	if (companies.length === 0) {
		throw new Error('uppartners: no companies on the page');
	}
	if (!companies.some((company) => company.url)) {
		throw new Error("uppartners: the dialogs' website buttons moved");
	}

	return companies;
}
