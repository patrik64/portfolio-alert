import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://www.originventures.com/portfolio';
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// squarespace, the wall of logos rebuilt by hand (first seen on 2026-12-18):
// a company is a card that turns over, its logo on the front with the
// company's name as the picture's alt text, and on the back a line about it
// and a "Visit website" link. the old wall published no name as text, so
// the old scraper pieced names together from logo files, captions and the
// carousel and kept only what the company's address confirmed; the alt text
// now names every company outright. the fund still files a company under
// nothing — no sector, no stage, no status — so every company here is left
// with no category. a link to a company's site can carry a campaign's
// tracking ("?utm_source=…&gclid=…"); it is kept to the address alone.
//
// the alt text writes a few companies otherwise than they were stored, one
// of them misspelled; each is kept under the name it was stored as, so it is
// not taken for new.
const STORED_AS: Record<string, string> = {
	controlrooms: 'Control Rooms',
	'pattern labs': 'Pattern',
	'r2 wireless': 'R2',
	tovlala: 'Tovala'
};

const CARD = /(?=<div class="flip-card"[\s>])/;
const NAME = /<img\b[^>]*\bclass="flip-card-img"[^>]*\balt="([^"]*)"/;
const SITE = /<a\b[^>]*\bhref="(https?:\/\/[^"]+)"/;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&amp;/g, '&');

const clean = (s: string) => unescape(s).replace(/\s+/g, ' ').trim();

// "https://www.15five.com/demo?utm_term=…" -> "https://www.15five.com/demo"
const bare = (url: string) => {
	try {
		const u = new URL(url);
		return `${u.origin}${u.pathname}`;
	} catch {
		return url;
	}
};

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const card of html.split(CARD).slice(1)) {
		const written = clean(card.match(NAME)?.[1] ?? '');
		const name = STORED_AS[written.toLowerCase()] ?? written;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const site = card.match(SITE)?.[1];
		companies.push({ name, category: '', url: site ? bare(unescape(site)) : '' });
	}

	if (companies.length === 0) {
		throw new Error('origin: no cards on the portfolio page');
	}
	if (!companies.some((company) => company.url)) {
		throw new Error("origin: the cards' website links moved");
	}

	return companies;
}
