import type { ScrapedCompany } from './types';

const BASE_URL = 'https://www.lsvp.com';
const PAGE_URL = `${BASE_URL}/companies.md`;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
// lsvp.com drops requests under aggressive parallel fetching — keep batches
// small, pause between them, and retry failures with backoff
const BATCH_SIZE = 16;
const BATCH_DELAY_MS = 150;
// the fetch has four minutes before the app calls it off; on a slow night the
// remaining company files are abandoned in time to return what's been
// gathered, costing nothing but the website links of that night's newcomers
const DETAIL_BUDGET_MS = 150_000;

// a site "built for agents" since the rebuild first seen on 2026-12-01: the
// html pages are gone (/companies/ sends its visitors to the home page) and
// the site is published as markdown. companies.md lists every company the
// firm has backed, a line each, its name linking a file of its own, then its
// sectors and its status, either one missing for some:
//
//   - [Abstract](https://www.lsvp.com/companies/abstract.md) — Enterprise — Acquired by Tiny Capital
//
// the status is "Private", "Public", "Public via SPAC" or "Acquired by …";
// "Private" says nothing and is dropped, and a company public or bought is an
// exit. "Spotlight" among the sectors is the site's own pick, not a sector.
// the company's file names its site ("- **Website:** https://abstract.com/"),
// and the files are fetched in batches for it; a company whose file will not
// load, or names no site, links to its file.
//
// the old pages wrote apostrophes curled; the companies stored under those
// names keep them, so they are not taken for new.
const STORED_AS: Record<string, string> = {
	"byju's": 'Byju’s',
	"it's good": 'It’s Good'
};

const LINE = /^- \[(.+?)\]\((https:\/\/www\.lsvp\.com\/companies\/[^)\s]+\.md)\)(.*)$/gm;
const STATUS = /^(?:Private|Public(?: via SPAC)?|Acquired\b.*)$/;
const WEBSITE = /^- \*\*Website:\*\*\s*(https?:\/\/\S+)/m;
const STEALTH = /^stealth\b/i;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// markdown's backslash escapes undone
const unescape = (s: string) => s.replace(/\\([\\`*_{}[\]()#+\-.!|<>])/g, '$1').trim();

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/\s*,\s*/g, ' / ');

async function fetchWebsite(file: string, attempt = 1): Promise<string> {
	try {
		const resp = await fetch(file, { headers: { 'User-Agent': UA } });
		if (!resp.ok) throw new Error(`${resp.status}`);
		return (await resp.text()).match(WEBSITE)?.[1] ?? '';
	} catch {
		if (attempt < 2) {
			await sleep(500);
			return fetchWebsite(file, attempt + 1);
		}
		return '';
	}
}

// without the list there is nothing to scrape, so it alone is worth waiting
// out a rate-limit for
async function fetchList(): Promise<string> {
	let lastError: unknown;
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
			if (!resp.ok) throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
			return await resp.text();
		} catch (err) {
			lastError = err;
			if (attempt < 3) await sleep(5000 * attempt);
		}
	}
	throw lastError;
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const md = await fetchList();

	const entries: { name: string; file: string; category: string }[] = [];
	const seen = new Set<string>();
	for (const [, written, file, rest] of md.matchAll(LINE)) {
		const name = STORED_AS[unescape(written).toLowerCase()] ?? unescape(written);
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const parts = rest
			.split(' — ')
			.map((part) => part.trim())
			.filter(Boolean);
		const status = parts.length > 0 && STATUS.test(parts[parts.length - 1]) ? parts.pop()! : '';
		const sectors = (parts[0] ?? '')
			.split(',')
			.map((s) => s.trim())
			.filter((s) => s && s !== 'Spotlight');
		const exited = status !== '' && status !== 'Private';
		entries.push({
			name,
			file,
			category: [...sectors, exited ? tag(status) : '', exited ? 'Exited' : '']
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', ')
		});
	}

	if (entries.length === 0) {
		throw new Error('lightspeed: no companies in companies.md — the list moved');
	}

	const started = Date.now();
	const companies: ScrapedCompany[] = [];
	for (let i = 0; i < entries.length; i += BATCH_SIZE) {
		const batch = entries.slice(i, i + BATCH_SIZE);
		const outOfTime = Date.now() - started > DETAIL_BUDGET_MS;
		const results = await Promise.all(
			batch.map(async ({ name, file, category }) => ({
				name,
				category,
				url: (outOfTime ? '' : await fetchWebsite(file)) || file
			}))
		);
		companies.push(...results);
		if (!outOfTime) await sleep(BATCH_DELAY_MS);
	}

	return companies;
}
