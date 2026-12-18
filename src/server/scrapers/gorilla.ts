import type { ScrapedCompany } from './types';

const BASE_URL = 'https://gorillacapital.fi';
const PAGE_URL = `${BASE_URL}/portfolio`;
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// next.js since 2026-12-17, in place of the wordpress theme: the page draws a
// few cards at a time, but the whole portfolio rides along in the page's
// data as one list of records — the company's name, the slug of its page
// here, the fund it came from ("Fund III"), its sectors, its country, and
// whether the fund is out of it ("exited": true for the fifteen the page
// counts as positive exits). the records name no company's own site, which
// is on its page here, one of a hundred and eighty, so a company links to
// that page. the fund, the sectors and an exit are kept as tags. the names
// are capitalized by the stylesheet, so they are kept as written ("eWatt").
//
// the records write some companies out in full where the old cards
// shortened them; each is kept under the name it was stored as, so it is not
// taken for new. the list also brought in the fund's first fund, which the
// old page did not show.
const STORED_AS: Record<string, string> = {
	'agenton ai': 'Agenton',
	'eid easy': 'Eideasy',
	'hukka ai': 'Hukka',
	'remos space systems': 'Remos',
	'tsf (thermal storage finland)': 'TSF',
	'vinden storage': 'Vinden'
};

const PUSH = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
const LIST = '{"companies":[';
const STEALTH = /^stealth\b/i;

interface Company {
	name?: string;
	slug?: string;
	fund?: string;
	sector?: string[];
	exited?: boolean;
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	// the page's data comes in pieces, each a json string
	const data = [...html.matchAll(PUSH)].map(([, piece]) => JSON.parse(`"${piece}"`) as string).join('');
	const at = data.indexOf(LIST);
	if (at < 0) {
		throw new Error('gorilla: no company list in the page data');
	}
	// the list is read as json from its opening bracket; the decoder stops
	// at the end of it, and what follows is cut off by hand
	const opening = at + LIST.length - 1;
	let depth = 0;
	let end = opening;
	let quoted = false;
	for (let i = opening; i < data.length; i++) {
		const ch = data[i];
		if (quoted) {
			if (ch === '\\') i++;
			else if (ch === '"') quoted = false;
		} else if (ch === '"') quoted = true;
		else if (ch === '[' || ch === '{') depth++;
		else if ((ch === ']' || ch === '}') && --depth === 0) {
			end = i + 1;
			break;
		}
	}
	const records = JSON.parse(data.slice(opening, end)) as Company[];

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const record of records) {
		const written = (record.name ?? '').replace(/\s+/g, ' ').trim();
		const name = STORED_AS[written.toLowerCase()] ?? written;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const fund = (record.fund ?? '').trim();
		companies.push({
			name,
			category: [
				/^fund\s+\S/i.test(fund) ? fund : '',
				...(record.sector ?? []).map((sector) => sector.trim()),
				record.exited ? 'Exited' : ''
			]
				.filter((tag, i, all) => tag && all.indexOf(tag) === i)
				.join(', '),
			url: record.slug ? `${PAGE_URL}/${record.slug}` : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error('gorilla: no companies on the portfolio page');
	}

	return companies;
}
