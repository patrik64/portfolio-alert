import type { ScrapedCompany } from './types';

const BASE_URL = 'https://www.fprimecapital.com';
const PAGE_URL = `${BASE_URL}/portfolio/`;
const BATCH_SIZE = 6;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// wordpress: the whole portfolio is one page of logos, each linking the
// company's page here under the company's name, with a line about it and,
// for one that has been sold or listed, how ("Acquired by Eagle
// Pharmaceuticals / EURONEXT: ACPH", "NASDAQ: TOST"). the list names no
// company's own site — that is on the company's page, one of hundreds — so a
// company links to its page here. what the fund files a company under is
// only in the filters, each a page of its own listing the companies it
// holds: the sectors, the fund's categories, the regions, and the status,
// "Acquired" and "Public" being the companies the fund is out of. those
// pages are read in batches; one that will not load costs its label for the
// night, not the fetch. a note that is not an exit ("Formerly Capital Rx")
// is not kept.

// on 2026-12-17 cloudflare put its bot challenge in front of the whole site,
// for a laptop as for the deployment; the rest api answers but holds no
// portfolio type. while the challenge stands the fund's jobs board is read
// instead, which getro runs on a host of its own: a page naming the board's
// network, then getro's search, a dozen companies at a time. the board is
// the fund's list but not its whole portfolio — about a hundred and eighty of
// the four hundred, and a company shows only once the fund adds it — so the
// site is asked first every run and read again as soon as it answers. the
// board files a company under its industries and its stage, says which were
// acquired but not which went public, and spells many names its own way;
// those are read as stored from the site.
const BOARD_URL = 'https://jobs.fprimecapital.com/companies';
const GETRO_API = 'https://api.getro.com/api/v2';
const BOARD_UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';
const BOARD_PAGES = 40;
const PACE_MS = 150;
const NEXT_DATA = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/;
const BOARD_STORED_AS: Record<string, string> = {
	'3f': '3F Labs',
	'abk biomedical': 'ABK Biomedical, Inc.',
	'arboretum lifesciences': 'Arboretum',
	'arexeratx.com': 'Arexera Therapeutics',
	'astraeus wealth tech': 'Astraeus',
	eaglebrook: 'Eaglebrook Advisors',
	'eleos health': 'Eleos',
	'elucidata corporation': 'Elucidata',
	'embark veterinary': 'Embark',
	'ethena labs': 'Ethena',
	flipside: 'Flipside Crypto',
	genomics: 'Genomics Ltd',
	'jump - advisor ai': 'Jump',
	'lemon cash': 'Lemon',
	'limitless labs': 'Limitless.Exchange',
	madaket: 'Madaket Health',
	// the company behind cyclops, at cyclops's address
	'mythical labs': 'Cyclops',
	'nchroma bio': 'nChromaBio',
	papaya: 'Papaya Payments',
	plume: 'Plume Network',
	'prosper marketplace': 'Prosper',
	puffer: 'Puffer Finance',
	// simon data renamed itself simon ai
	'simon data': 'Simon AI',
	stride: 'Stride Health',
	't-therapeutics ltd': 'T-Therapeutics',
	'unison home ownership investors': 'Unison',
	venice: 'Venice AI',
	warmly: 'Warmly,',
	welbehealth: 'Welbe Health',
	'zus health': 'Zus'
};
// getro's stages, as the fund's tags would write them
const STAGES: Record<string, string> = {
	pre_seed: 'Pre-Seed',
	seed: 'Seed',
	series_a: 'Series A',
	series_b: 'Series B',
	series_c: 'Series C',
	series_d: 'Series D',
	series_e: 'Series E',
	growth: 'Growth',
	acquisition: 'Acquired'
};

interface BoardCompany {
	name?: string;
	domain?: string;
	stage?: string;
	visible_industry_tags?: string[];
}

const ITEM = /(?=<div[^>]*class="[^"]*\bportfolio_item\b(?!_))/;
const LINK = /<a\b[^>]*\bhref="([^"]+)"[^>]*\btitle="([^"]*)"/;
const NOTE = /class="[^"]*\bportfolio_item_nasdaq\b[^"]*"[^>]*>([\s\S]*?)<\/div>/;
// a filter: its page and the label beside it
const FILTER =
	/<a\b[^>]*\bhref="(https:\/\/www\.fprimecapital\.com\/portfolio\/(team_sector|portfolio_category|portfolio_region|portfolio_status)-[^"#/]+\/)[^"]*"[^>]*>([\s\S]*?)<\/a>/g;
const EXITED_STATUS = /^(acquired|public)$/i;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&amp;/g, '&');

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

interface Listed {
	name: string;
	page: string;
	note: string;
}

function listed(html: string): Listed[] {
	return html
		.split(ITEM)
		.slice(1)
		.flatMap((item) => {
			const link = item.match(LINK);
			const name = clean(link?.[2] ?? '');
			if (!link || !name) return [];
			return [{ name, page: unescape(link[1]), note: tag(item.match(NOTE)?.[1] ?? '') }];
		});
}

interface Filter {
	url: string;
	group: string;
	label: string;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readBoard(): Promise<ScrapedCompany[]> {
	const resp = await fetch(BOARD_URL, { headers: { 'User-Agent': BOARD_UA } });
	if (!resp.ok) {
		throw new Error(`fprime: the site is behind cloudflare's challenge and the jobs board answered ${resp.status}`);
	}
	const data = (await resp.text()).match(NEXT_DATA)?.[1];
	const network = data ? (JSON.parse(data)?.props?.pageProps?.network as { id?: string | number } | undefined) : undefined;
	if (!network?.id) {
		throw new Error("fprime: the jobs board names no network — getro's page moved");
	}

	const found: BoardCompany[] = [];
	let count = Infinity;
	for (let page = 0; page < BOARD_PAGES && found.length < count; page++) {
		if (page > 0) await wait(PACE_MS);
		const answer = await fetch(`${GETRO_API}/collections/${network.id}/search/companies`, {
			method: 'POST',
			headers: { 'User-Agent': BOARD_UA, 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ hitsPerPage: 12, page, query: '', filters: '' })
		});
		if (!answer.ok) {
			throw new Error(`fprime: getro's company search answered ${answer.status} on page ${page}`);
		}
		const { results } = (await answer.json()) as { results?: { companies?: BoardCompany[]; count?: number } };
		const companies = results?.companies ?? [];
		count = results?.count ?? 0;
		if (companies.length === 0) break;
		found.push(...companies);
	}
	// a part of the list must not pass for the whole
	if (found.length === 0 || found.length < count) {
		throw new Error(`fprime: getro's search gave ${found.length} of the ${count} companies it counts`);
	}

	const result: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const company of found) {
		const shown = clean(company.name ?? '');
		const name = BOARD_STORED_AS[shown.toLowerCase()] ?? shown;
		const domain = (company.domain ?? '').trim().toLowerCase().replace(/^www\./, '');
		// the board lists the fund too, for its own openings
		if (!name || STEALTH.test(name) || domain === 'fprimecapital.com' || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const stage = STAGES[clean(company.stage ?? '').toLowerCase()] ?? '';
		result.push({
			name,
			category: [...(company.visible_industry_tags ?? []).map(tag), stage, stage === 'Acquired' ? 'Exited' : '']
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: domain ? `https://${domain}` : BOARD_URL
		});
	}
	return result;
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (resp.headers.get('cf-mitigated') === 'challenge') {
		return readBoard();
	}
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();
	const companies = listed(html);
	if (companies.length === 0) {
		throw new Error('fprime: no companies on the portfolio page');
	}

	const filters = new Map<string, Filter>();
	for (const [, url, group, label] of html.matchAll(FILTER)) {
		if (!filters.has(url)) filters.set(url, { url, group, label: tag(label) });
	}

	// each company's page, with the labels of the filters listing it
	const labels = new Map<string, { group: string; label: string }[]>();
	const pending = [...filters.values()];
	for (let i = 0; i < pending.length; i += BATCH_SIZE) {
		const batch = pending.slice(i, i + BATCH_SIZE);
		const pages = await Promise.all(batch.map((f) => fetchText(f.url).catch(() => '')));
		batch.forEach((filter, j) => {
			for (const { page } of listed(pages[j])) {
				labels.set(page, [...(labels.get(page) ?? []), filter]);
			}
		});
	}

	const result: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const company of companies) {
		if (STEALTH.test(company.name) || seen.has(company.name.toLowerCase())) continue;
		seen.add(company.name.toLowerCase());
		const filed = labels.get(company.page) ?? [];
		const exited = filed.some((f) => f.group === 'portfolio_status' && EXITED_STATUS.test(f.label));
		result.push({
			name: company.name,
			category: [
				...filed.filter((f) => f.group === 'team_sector').map((f) => f.label),
				...filed.filter((f) => f.group === 'portfolio_category').map((f) => f.label),
				...filed.filter((f) => f.group === 'portfolio_region').map((f) => f.label),
				exited ? company.note : '',
				exited ? 'Exited' : ''
			]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: company.page
		});
	}

	return result;
}
