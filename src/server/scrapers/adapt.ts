import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://adaptvc.com/companies';
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// a hand-made page since the move off framer first seen on 2026-12-04: the
// companies are rows of a sortable list, each a <div data-name data-stage>
// whose button shows the name, a line about it and the current stage, and
// whose panel opens on the company's fields, each a label then its value:
// "Based:", "Invested in:" (the stage the fund came in at), "Current stage:",
// "Sector:" and "Link:", its site, or the buyer's on a few it was sold to.
// the sectors, the city and the stage the fund came in at are kept as tags,
// and a current stage of "Acquired" or "IPO" as how the fund got out; a stage
// short of that is left out, as it moves on and a stored row would not
// follow it.

const ROW = /(?=<div\b[^>]*\bdata-name=")/;
const NAME = /^<div\b[^>]*\bdata-name="([^"]*)"/;
const FIELD = /<span\b[^>]*>\s*([A-Z][\w ]*:)\s*<\/span>\s*<span\b[^>]*>([\s\S]*?)<\/span>\s*<\/div>/g;
const HREF = /<a\b[^>]*\bhref="([^"]*)"/;
const OUT = /^(?:acquired|ipo|merged|exited)\b/i;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&#0?38;|&amp;/g, '&');

const clean = (s: string) => unescape(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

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
	for (const row of html.split(ROW).slice(1)) {
		const name = clean(row.match(NAME)?.[1] ?? '');
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const fields = new Map([...row.matchAll(FIELD)].map(([, label, value]) => [label, value]));
		const current = tag(fields.get('Current stage:') ?? '');
		const out = OUT.test(current);
		const site = unescape(fields.get('Link:')?.match(HREF)?.[1] ?? '').trim();
		companies.push({
			name,
			category: [
				...clean(fields.get('Sector:') ?? '')
					.split(/\s*,\s*/)
					.map(tag),
				tag(fields.get('Based:') ?? ''),
				tag(fields.get('Invested in:') ?? ''),
				out ? current : '',
				out ? 'Exited' : ''
			]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: /^https?:\/\//i.test(site) ? site : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error('adapt: no company rows on the companies page');
	}
	// a row without its panel would be kept with nothing to file it under
	if (!companies.some((company) => company.category)) {
		throw new Error("adapt: the rows' fields moved");
	}

	return companies;
}
