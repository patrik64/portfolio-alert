import type { ScrapedCompany } from './types';

const BASE_URL = 'https://newfundcap.com';
const PAGE_URL = `${BASE_URL}/portfolio`;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const BATCH_SIZE = 8;
const MAX_PAGES = 30;
const DETAIL_BUDGET_MS = 150_000;

// next.js since the drupal site went (first seen on 2026-12-04): the portfolio
// is a grid of twenty-four cards to a page ("?page=2"), each the company's
// name and a link to its page here, and the page's own structured data says
// how many there are in all. a card says nothing else about the company, and
// the filters no longer come back as lists of companies to read the labels
// off, apart from "Current" and "Former": a former company is one the fund
// has left, kept as an exit, and the former ones are read off that filter's
// own pages ("?status=Former").
//
// what the fund knows besides is on each company's page: its own site, the
// categories the fund files it under and the country its structured data
// gives. those pages are fetched in batches, against a budget, and a company
// whose page is not read links to that page instead, with nothing to file it
// under. a list that comes up short of its own count fails the run.
//
// the new site names companies the way the fund's own records do, with their
// former names in brackets ("Haiku (ex-Clerk)"), a holding's name after a
// slash and a legal form here and there. the bracketed note is dropped, and a
// company the old site wrote otherwise is kept under the name it was stored
// as, so it is not taken for new. a company the fund will not name yet is
// listed under its sector and a number ("DefenseTech #1") and is left out,
// like a stealth one.

const CARD = /<a\b[^>]*\bhref="\/portfolio\/([^"/?#]+)"[^>]*>\s*<h3\b[^>]*>([\s\S]*?)<\/h3>/g;
const COUNT = /"numberOfItems":(\d+)/;
const SITE = /<a\b[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*\baria-label="Visit [^"]*\bofficial website\b/;
const CATEGORIES = /\baria-label="[^"]*\bcategories"[^>]*>([\s\S]*?)<\/div>/;
const TAG = /<span\b[^>]*\bclass="tag\b[^"]*"[^>]*>([\s\S]*?)<\/span>/g;
const COUNTRY = /"addressCountry":"([^"]*)"/g;
const STEALTH = /^stealth\b/i;
const UNNAMED = /\s#\d+$/;
const NOTE = /\s*\([^)]*\)/g;

const STORED_AS: Record<string, string> = {
	'909c / over-graph': '909c',
	'ai-stroke': 'AI Stroke',
	alchemynano: 'Alchemy',
	'blue industry and science': 'Blue Industry&Science',
	'bolero music': 'Bolero',
	brightflow: 'Brightflow AI',
	brâam: 'Atelier Brâam',
	'camping and co digital services gmbh': 'Camping and Co',
	'castellum ai': 'Castellum.AI',
	cezam: 'Keria (ex-Cezam)',
	'chilli.club': 'Chilli',
	'climb credit': 'Climb',
	'comeen play': 'Comeen',
	covalt: 'Covalt (ex-Pono)',
	'dexter learning': 'Dexter',
	eanovation: 'Eano',
	evera: 'Evera (ex Gleev)',
	// agathos renamed itself evidencecare
	evidencecare: 'Agathos',
	// visage's maker
	'hoist technologies, inc.': 'Visage',
	'medtech s.a.': 'Medtech',
	'octopepper / yummypets': 'Yummypets',
	'oko finance': 'Oko',
	// the old site's spelling
	'olimpe technology': 'Olimpe Technlogy',
	provect: 'Provect AI.',
	qra: 'QRA Corp',
	quasardb: 'Quasar',
	'savvy aka embeddables': 'Embeddables',
	'shape measure': 'ShapeMeasure',
	'solive holding': 'Solive (ex-Homeland)',
	sonet: 'Sonet.io',
	'sun trade travel': 'Suntrade Travel',
	swap: 'Swap Food',
	'trade it': 'TradeIt'
};

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;|&#8220;|&#8221;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&#0?38;|&amp;/g, '&');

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

// every company a listing holds, page by page, and the count it gives
async function listing(query: string): Promise<Map<string, string>> {
	const url = (page: number) => `${PAGE_URL}?${query}${query ? '&' : ''}page=${page}`;
	const first = await fetchText(url(1));
	const count = Number(first.match(COUNT)?.[1] ?? 0);
	const listed = new Map<string, string>();
	const read = (html: string) => {
		for (const [, slug, name] of html.matchAll(CARD)) {
			if (listed.has(slug)) continue;
			const given = clean(name);
			const bare = given.replace(NOTE, '').trim() || given;
			listed.set(slug, STORED_AS[bare.toLowerCase()] ?? bare);
		}
	};
	read(first);
	const perPage = listed.size;
	const pages = perPage ? Math.min(Math.ceil(count / perPage), MAX_PAGES) : 0;
	for (let page = 2; page <= pages; page += BATCH_SIZE) {
		const batch = Array.from({ length: Math.min(BATCH_SIZE, pages - page + 1) }, (_, i) => page + i);
		(await Promise.all(batch.map((n) => fetchText(url(n))))).forEach(read);
	}
	// a short list would make newcomers of what it missed on the next full one
	if (listed.size < count) {
		throw new Error(`newfund: read ${listed.size} of the ${count} companies the ${query || 'portfolio'} listing gives`);
	}
	return listed;
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const listed = await listing('');
	if (listed.size === 0) {
		throw new Error('newfund: no companies in the portfolio grid');
	}
	const former = await listing('status=Former');

	const started = Date.now();
	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	const cards = [...listed].filter(([, name]) => name && !STEALTH.test(name) && !UNNAMED.test(name));
	let read = 0;
	for (let i = 0; i < cards.length; i += BATCH_SIZE) {
		const batch = cards.slice(i, i + BATCH_SIZE);
		const pages =
			Date.now() - started < DETAIL_BUDGET_MS
				? await Promise.all(batch.map(([slug]) => fetchText(`${PAGE_URL}/${slug}`).catch(() => '')))
				: batch.map(() => '');
		batch.forEach(([slug, name], j) => {
			if (seen.has(name.toLowerCase())) return;
			seen.add(name.toLowerCase());
			const page = pages[j];
			if (page) read++;
			const site = unescape(page.match(SITE)?.[1] ?? '');
			companies.push({
				name,
				category: [
					...[...(page.match(CATEGORIES)?.[1] ?? '').matchAll(TAG)].map((m) => tag(m[1])),
					...[...page.matchAll(COUNTRY)].map((m) => tag(m[1])),
					former.has(slug) ? 'Exited' : ''
				]
					.filter((t, k, all) => t && all.indexOf(t) === k)
					.join(', '),
				url: site || `${PAGE_URL}/${slug}`
			});
		});
	}

	// without the company pages every company would link its page here
	if (read === 0) {
		throw new Error("newfund: no company page would load");
	}

	return companies;
}
