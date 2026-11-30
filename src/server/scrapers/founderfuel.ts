import type { ScrapedCompany } from './types';

const BASE_URL = 'https://realventures.com';
// founderfuel.com has sent its visitors here, Real Ventures' own site, since 2026-11-24
const PAGE_URL = `${BASE_URL}/founderfuel`;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// Real Ventures' site, a react app rebuilt as next.js on 2026-11-29: the
// accelerator's page draws its alumni in the browser from records baked into
// one of the page's script chunks — every company that went through
// FounderFuel, with its site, its status ("active", "acquired", "shutdown"),
// its stage ("seed", "ma", "public"), its cohort ("2012-spring") and its
// sectors, and a line saying how it stands ("Acquired by Unity Technologies,
// March 2014"). the chunks' names carry a build hash, so the page's own are
// read in turn until one holds the records, the objects that have a cohort
// and a status. the minifier has written their strings in backticks and in
// double quotes, and either is read.
//
// an acquired company is an exit, its buyer kept when the line names one, as
// is one whose stage says "ma" or "public"; a company shut down folded rather
// than exited, and keeps the word only.

// the page's chunks, as script tags and as the paths its payload names
const CHUNK = /\/_next\/static\/chunks\/[\w.-]+\.js/g;
const RECORD = /\{name:["`]/g;
const STEALTH = /^stealth\b/i;

// "food-and-beverage-tech" -> "Food And Beverage Tech", "series-a" -> "Series A"
const titled = (slug: string) =>
	slug
		.split('-')
		.filter(Boolean)
		.map((word) => (word.length === 1 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
		.join(' ');

// "2012-spring" -> "Spring 2012", "2016" -> "2016"
const cohortOf = (slug: string) => {
	const [year, season] = slug.split('-');
	return season ? `${titled(season)} ${year}` : year;
};

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/\s*,\s*/g, ' / ');

// the record that opens at `start`, up to the brace that closes it; its
// strings may hold braces of their own
function recordAt(js: string, start: number): string {
	let depth = 0;
	for (let i = start; i < js.length; i++) {
		const ch = js[i];
		if (ch === '`' || ch === '"' || ch === "'") {
			for (i++; i < js.length && js[i] !== ch; i++) if (js[i] === '\\') i++;
		} else if (ch === '{') depth++;
		else if (ch === '}' && --depth === 0) return js.slice(start, i + 1);
	}
	return '';
}

// a string literal's text, its escapes undone
const literal = (s: string) =>
	s.replace(/\\(u\{[0-9a-f]+\}|u[0-9a-f]{4}|x[0-9a-f]{2}|[\s\S])/gi, (_, e: string) => {
		if (/^u\{/i.test(e)) return String.fromCodePoint(parseInt(e.slice(2, -1), 16));
		if (/^[ux][0-9a-f]/i.test(e) && e.length > 1) return String.fromCodePoint(parseInt(e.slice(1), 16));
		return e === 'n' ? '\n' : e === 't' ? '\t' : e;
	});

// a string, in backticks or double quotes
const STRING = String.raw`(?:\x60((?:[^\x60\\]|\\.)*)\x60|"((?:[^"\\]|\\.)*)")`;

const field = (record: string, name: string) => {
	const m = record.match(new RegExp(`[{,]${name}:${STRING}`));
	return literal(m?.[1] ?? m?.[2] ?? '').trim();
};

const list = (record: string, name: string) =>
	[...(record.match(new RegExp(String.raw`[{,]${name}:\[([^\]]*)\]`))?.[1] ?? '').matchAll(new RegExp(STRING, 'g'))].map(
		(m) => literal(m[1] ?? m[2] ?? '').trim()
	);

async function fetchText(url: string): Promise<string> {
	const resp = await fetch(url, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${url}: ${resp.status}`);
	}
	return resp.text();
}

// the alumni's records, from the first of the page's chunks that holds them
async function recordsOf(html: string): Promise<string[]> {
	const chunks = [...new Set(html.match(CHUNK) ?? [])];
	if (chunks.length === 0) {
		throw new Error('founderfuel: the page names no script chunks — the site moved');
	}
	for (const chunk of chunks) {
		const js = await fetchText(`${BASE_URL}${chunk}`);
		if (!js.includes('cohort:') || !js.includes('activity:')) continue;
		const records = [...js.matchAll(RECORD)]
			.map((m) => recordAt(js, m.index ?? 0))
			.filter((record) => /[{,]activity:["`]/.test(record) && /[{,]cohort:["`]/.test(record));
		if (records.length > 0) return records;
	}
	return [];
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const records = await recordsOf(await fetchText(PAGE_URL));

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const record of records) {
		const name = field(record, 'name');
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const status = field(record, 'activity');
		const stage = field(record, 'investment');
		const cohort = field(record, 'cohort');
		// "Acquired by Unity Technologies, March 2014" -> the buyer, not the month
		const said = field(record, 'details');
		const sold = /^acquired by\b/i.test(said) ? tag(said.split(',')[0]) : '';
		const exited = status === 'acquired' || stage === 'ma' || stage === 'public';
		const site = field(record, 'url');
		companies.push({
			name,
			category: [
				...list(record, 'industries').map(titled),
				stage && stage !== 'ma' ? titled(stage) : '',
				cohort ? `Cohort ${cohortOf(cohort)}` : '',
				status === 'shutdown' ? 'Shutdown' : '',
				sold,
				exited ? 'Exited' : ''
			]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: /^https?:\/\//i.test(site) ? site : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error("founderfuel: no alumni records in the page's script chunks");
	}

	return companies;
}
