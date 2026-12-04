import type { ScrapedCompany } from './types';

const BASE_URL = 'https://www.eurazeo.com';
// /en/investments sends its visitors here since the rebuild first seen on 2026-12-04
const PAGE_URL = `${BASE_URL}/en/portfolio`;
const API_URL = `${BASE_URL}/api/strapi/api/participations`;
const PER_PAGE = 100;
const MAX_PAGES = 30;
const PACE_MS = 150;
const REFUSED_MS = 20_000;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// a nuxt site over strapi since the drupal one went: the portfolio page draws
// its list in the browser from strapi's "participations", which the site
// serves to anyone through its own proxy, a hundred to a page. each is a
// record with the company's name, its site, the dates the group came in and
// got out, its status ("In portfolio" or "Divested"), its sector, its region,
// and the asset class ("Private Equity", "Private Debt", "Real Assets"), the
// business ("Venture", "Buyout") and the strategy ("Venture Digital",
// "Elevate") that hold it. only private equity is read: private debt and
// real assets are loans and buildings rather than companies the group holds a
// stake in. the strategy, the sector, the region and the year are kept as
// tags, and a divestment as an exit. the pages are fetched one at a time, and
// a list that comes up short of its own count fails the run.
//
// the new list writes some companies otherwise than the old page did, a few
// under the names they have taken since; each is kept under the name it was
// stored as, so it is not taken for new.
const STORED_AS: Record<string, string> = {
	'3p': '3P Software',
	'altaïr': 'Groupe Altaïr',
	'asmodée': 'Asmodee',
	arsenals: 'Arsenals AI',
	egide: 'Egide Tech',
	elemica: 'Elemica Inc',
	// linvosges' maker, stored under its former name
	'mk direct': 'Groupe ROSA',
	// monbuilding renamed itself witco
	witco: 'Monbuilding.com',
	younited: 'Younited Credit'
};

interface Named {
	name?: string | null;
}

interface Participation {
	companyName?: string | null;
	website?: string | null;
	entryDate?: string | null;
	exitDate?: string | null;
	portfolioStatus?: string | null;
	sector?: string | null;
	location?: string | null;
	assetClass?: Named | null;
	strategy?: Named | null;
}

interface Page {
	data?: Participation[];
	meta?: { pagination?: { pageCount?: number; total?: number } };
}

const DIVESTED = /^(?:divested|exited|realised|realized)$/i;
const UNSAID = /^(?:-|other|others|all|n\/a)$/i;
const STEALTH = /^stealth\b/i;

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string | null | undefined) => {
	const t = clean(s).replace(/\s*,\s*/g, ' / ');
	return UNSAID.test(t) ? '' : t;
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// one page of the list; a refusal is waited out once
async function page(n: number): Promise<Page> {
	const query = [
		'locale=en',
		`pagination%5Bpage%5D=${n}`,
		`pagination%5BpageSize%5D=${PER_PAGE}`,
		'populate%5B0%5D=assetClass',
		'populate%5B1%5D=strategy'
	].join('&');
	for (let attempt = 0; ; attempt++) {
		const resp = await fetch(`${API_URL}?${query}`, { headers: { 'User-Agent': UA } });
		if (resp.status === 429 && attempt === 0) {
			await resp.body?.cancel();
			await wait(REFUSED_MS);
			continue;
		}
		if (!resp.ok) {
			throw new Error(`eurazeo: page ${n} of the participations would not load (${resp.status})`);
		}
		return (await resp.json()) as Page;
	}
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const participations: Participation[] = [];
	let total = 0;
	for (let n = 1; n <= MAX_PAGES; n++) {
		if (n > 1) await wait(PACE_MS);
		const { data = [], meta } = await page(n);
		participations.push(...data);
		total = meta?.pagination?.total ?? total;
		if (data.length === 0 || n >= (meta?.pagination?.pageCount ?? 0)) break;
	}
	// a short list would make newcomers of what it missed on the next full one
	if (participations.length < total) {
		throw new Error(`eurazeo: read ${participations.length} of the ${total} participations listed`);
	}

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const p of participations) {
		if (clean(p.assetClass?.name).toLowerCase() !== 'private equity') continue;
		const written = clean(p.companyName);
		const name = STORED_AS[written.toLowerCase()] ?? written;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const year = p.entryDate?.match(/^(?:19|20)\d{2}/)?.[0];
		const exited = DIVESTED.test(clean(p.portfolioStatus)) || !!p.exitDate;
		const site = clean(p.website);
		companies.push({
			name,
			category: [
				tag(p.strategy?.name),
				tag(p.sector),
				tag(p.location),
				year ? `Invested ${year}` : '',
				exited ? 'Exited' : ''
			]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: /^https?:\/\//i.test(site) ? site : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error('eurazeo: no private equity among the participations');
	}

	return companies;
}
