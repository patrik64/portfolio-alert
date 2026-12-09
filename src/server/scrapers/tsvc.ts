import type { ScrapedCompany } from './types';

const BASE_URL = 'https://tsvcap.com';
// /portfolio-new on the old webflow site 404s since the rebuild first seen on
// 2026-12-08
const PAGE_URL = `${BASE_URL}/portfolio/`;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// a hand-built site since the webflow one went: the portfolio page shows a few
// highlights and, under them, a directory of every company drawn by a script
// of its own from companies.json beside the page, or from the copy the page
// carries in a script tag (#company-data). each company in the file is a record
// with its name, its site, a tier — "ipo", "unicorn" or "backed" — and whether
// it was acquired; the page's copy leaves the tier out, so the file is read
// first and the copy only when the file will not load. the tier past "backed"
// and an acquisition are kept as tags.

const DATA = /<script\b[^>]*\bid="company-data"[^>]*>([\s\S]*?)<\/script>/;
const STEALTH = /^stealth\b/i;
const TIER: Record<string, string> = { ipo: 'IPO', unicorn: 'Unicorn' };

// the old page named most companies by the class its logo hung on ("Datafox1",
// "Centaurs Franklinwh"), and a few have been renamed since; each is kept
// under the name it was stored as, so it is not taken for new
const STORED_AS: Record<string, string> = {
	'alpine optoelectronics': 'Alpine',
	'angle health': 'Anglehealth',
	'automat solutions': 'Automat',
	'aviva links': 'Avivatechusa',
	// h2u technologies renamed itself calicat
	calicat: 'H2u Technologies',
	'd-matrix': 'D Matrix',
	datafox: 'Datafox1',
	'discure technologies': 'Discure',
	exa: 'Exa Labs',
	franklinwh: 'Centaurs Franklinwh',
	'ginkgo bioworks': 'Ginkgo',
	'jasper therapeutics': 'Jaspertherapeutics',
	'kinetic technologies': 'Kinetic',
	'lex machina': 'Lexmachina',
	'loop genomics': 'Metabiotech Aka Loop Genomics',
	myhealthteam: 'Myhealthteams',
	'nimble vr': 'Nimble Vr 3gear System',
	// cyberdontics renamed itself perceptive
	perceptive: 'Cyberdontics',
	pingpong: 'The Deep Aka Pingpong',
	plusai: 'Plus Ai',
	probius: 'Probiusdx',
	'quanergy systems': 'Quanergy',
	'zūm': 'Zum'
};

interface Record_ {
	name?: unknown;
	url?: unknown;
	tier?: unknown;
	acquired?: unknown;
}

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

async function fetchText(url: string): Promise<string> {
	const resp = await fetch(url, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${url}: ${resp.status}`);
	}
	return resp.text();
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const file = await fetchText(`${PAGE_URL}companies.json`).catch(() => '');
	const rows: unknown = JSON.parse(file || ((await fetchText(PAGE_URL)).match(DATA)?.[1] ?? '').trim() || 'null');
	if (!Array.isArray(rows)) {
		throw new Error('tsvc: the company directory is not a list');
	}

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const row of rows as Record_[]) {
		const given = clean(row.name);
		const name = STORED_AS[given.toLowerCase()] ?? given;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const site = clean(row.url);
		companies.push({
			name,
			category: [TIER[clean(row.tier).toLowerCase()] ?? '', row.acquired === true ? 'Acquired' : '']
				.filter(Boolean)
				.join(', '),
			url: /^https?:\/\//i.test(site) ? site : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error('tsvc: no companies in the directory');
	}

	return companies;
}
