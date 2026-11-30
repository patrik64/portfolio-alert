import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://www.earthandbeyond.ventures/portfolio';
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// a hand-made site since the move off wix on 2026-11-29: the portfolio page
// draws its cards in the browser from a list in its own script, `var CO=[…]`,
// a company each with its name, the industry the fund files it under (an id
// such as "resilience"), its technology (an id such as "photonics"), a line
// about it and its site. the ids are spelled out by two lists in the same
// script, INDUSTRIES ("Resilience") and SECTORS ("Optics & Photonics"), and
// both are kept as tags. nothing marks an exit.
//
// the wix page named no company, so its companies were stored under names
// read off their logos' addresses; the ones this list writes otherwise are
// kept under the names they were stored as, so they are not taken for new.
const STORED_AS: Record<string, string> = {
	'fusion mantle': 'Fusionmantle',
	mndl: 'MNDL Bio',
	'pixel-sight': 'Pixel Sight'
};

const COMPANIES = /\bvar CO\s*=\s*\[([\s\S]*?)\];/;
const INDUSTRIES = /\bvar INDUSTRIES\s*=\s*\[([\s\S]*?)\];/;
const SECTORS = /\bvar SECTORS\s*=\s*\[([\s\S]*?)\];/;
const RECORD = /\{([^{}]*)\}/g;
const STEALTH = /^stealth\b/i;

// a single-quoted string's text, its escapes undone
const literal = (s: string) =>
	s.replace(/\\(u[0-9a-f]{4}|x[0-9a-f]{2}|[\s\S])/gi, (_, e: string) =>
		/^[ux][0-9a-f]/i.test(e) && e.length > 1 ? String.fromCodePoint(parseInt(e.slice(1), 16)) : e === 'n' ? '\n' : e
	);

const field = (record: string, name: string) =>
	literal(record.match(new RegExp(String.raw`(?:^|[,\s])${name}:'((?:[^'\\]|\\.)*)'`))?.[1] ?? '').trim();

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/\s*,\s*/g, ' / ');

// a list of {id, name} records as a map from id to name
const labels = (block: string) =>
	new Map([...block.matchAll(RECORD)].map(([, record]) => [field(record, 'id'), field(record, 'name')]));

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	const list = html.match(COMPANIES)?.[1];
	if (!list) {
		throw new Error("earthandbeyond: no company list in the page's script — the page moved");
	}
	const industries = labels(html.match(INDUSTRIES)?.[1] ?? '');
	const sectors = labels(html.match(SECTORS)?.[1] ?? '');

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const [, record] of list.matchAll(RECORD)) {
		const written = field(record, 'n');
		const name = STORED_AS[written.toLowerCase()] ?? written;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const industry = field(record, 'i');
		const sector = field(record, 's');
		const site = field(record, 'u');
		companies.push({
			name,
			category: [tag(industries.get(industry) ?? ''), tag(sectors.get(sector) ?? '')]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: /^https?:\/\//i.test(site) ? site : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error('earthandbeyond: no companies on the portfolio page');
	}

	return companies;
}
