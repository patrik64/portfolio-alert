import type { ScrapedCompany } from './types';

const BASE_URL = 'https://www.kdtvc.com';
const PAGE_URL = `${BASE_URL}/portfolio`;
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// rebuilt in december 2026 as an app drawn in the browser. the page itself holds
// only a bare list for readers without scripts, names and a line about each; the
// site's one script carries the whole table, as json written into it at build
// time: a company's name, sector ("Therapeutics"), stage ("Series A", "Acquired",
// "IPO") and site, which the ones that are gone do without. the script's name
// carries a build hash, so it is looked up on the page.

const SCRIPT = /<script\b[^>]*\bsrc="(\/js\/[^"]+\.js)"/;
// the script lists companies again further on, for the job board and the map;
// the portfolio is the first
const TABLE = /"companies"\s*:\s*(?=\[)/;
// the job board gives a site for some the portfolio leaves without one
const JOB_BOARD_SITE = /"name"\s*:\s*"([^"]+)",\s*"companyUrl"\s*:\s*"(https?:[^"]+)"/g;

interface Row {
	name?: string;
	sector?: string;
	stage?: string;
	website?: string;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => clean(s).replace(/\s*,\s*/g, ' / ');

async function fetchText(url: string): Promise<string> {
	const resp = await fetch(url, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${url}: ${resp.status}`);
	}
	return resp.text();
}

// the array opening at `from`, up to the bracket that closes it
function arrayAt(source: string, from: number): string {
	let depth = 0;
	let quoted = false;
	for (let i = from; i < source.length; i++) {
		const c = source[i];
		if (quoted) {
			if (c === '\\') i++;
			else if (c === '"') quoted = false;
		} else if (c === '"') quoted = true;
		else if (c === '[') depth++;
		else if (c === ']' && --depth === 0) return source.slice(from, i + 1);
	}
	return '';
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const path = (await fetchText(PAGE_URL)).match(SCRIPT)?.[1];
	if (!path) {
		throw new Error('kdt: the page names no script to read the portfolio from');
	}
	const script = await fetchText(`${BASE_URL}${path}`);
	const table = script.match(TABLE);
	const rows = table ? arrayAt(script, table.index! + table[0].length) : '';
	if (!rows) {
		throw new Error("kdt: no portfolio table in the site's script");
	}

	const sites = new Map([...script.matchAll(JOB_BOARD_SITE)].map(([, name, site]) => [clean(name), site]));

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const row of JSON.parse(rows) as Row[]) {
		const name = clean(row.name ?? '');
		if (!name || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		companies.push({
			name,
			category: [tag(row.sector ?? ''), tag(row.stage ?? '')].filter(Boolean).join(', '),
			url: /^https?:\/\//i.test(row.website ?? '') ? row.website!.trim() : (sites.get(name) ?? '')
		});
	}

	if (companies.length === 0) {
		throw new Error('kdt: no companies in the portfolio table');
	}
	if (!companies.some((c) => c.category)) {
		throw new Error("kdt: the table's sectors and stages moved");
	}

	return companies;
}
