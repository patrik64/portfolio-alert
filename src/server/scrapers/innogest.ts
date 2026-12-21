import type { ScrapedCompany } from './types';

// innogest became origine sgr at the end of 2026, and its own site was suspended
// by its host. the venture fund's companies are on origine's portfolio page now
const PAGE_URL = 'https://www.originesgr.com/en/portfolio/';
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// next.js, with the cards in the html: a panel per strategy, private equity and
// venture capital, the venture fund's split again by area, and a card per company
// with its name, a line about it and when the fund came in ("Q3 2016 · Stake
// 15.5%"). the cards name no sites, so the companies link to the page. only what
// origine still holds is listed: the exits the old site showed are gone from it.
const PANEL = /(?=<div class="pf-(?:division-)?panel[\s"])/;
const PANEL_ID = /^<div class="pf-(division-)?panel[^"]*" id="([^"]+)"/;
const TAB = /<button[^>]*aria-controls="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g;
const CARD = /<article class="pf-card[\s\S]*?<\/article>/g;
const NAME = /<h3 class="pf-name">([^<]+)<\/h3>/;
const STATUS = /<span class="pf-status">([^<]*)<\/span>/;
const YEAR = /\b(?:Q[1-4]\s+)?((?:19|20)\d\d)\b/;

// the new page's spellings of companies stored from the old site
const STORED_AS: Record<string, string> = {
	cvlab: 'CV Lab',
	'greenbone ortho': 'GreenBone',
	// sardex's payments brand, the same company
	sardexpay: 'Sardex',
	// the old site went by the company's logo and address, soul-k
	soulkitchen: 'Soul-K'
};

const decode = (s: string) =>
	s
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');

const text = (s: string) => decode(s.replace(/<span class="ct">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, ' '))
	.replace(/\s+/g, ' ')
	.trim();

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	// the strategy and area tabs, by the panel each one opens
	const labels = new Map<string, string>();
	for (const [, id, label] of html.matchAll(TAB)) labels.set(id, text(label));

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	let strategy = '';
	for (const panel of html.split(PANEL).slice(1)) {
		const [, division, id] = panel.match(PANEL_ID) ?? [];
		if (!id) continue;
		// a strategy's panel opens before its areas', which only the venture fund has
		const area = division ? '' : (labels.get(id) ?? '');
		if (division) strategy = labels.get(id) ?? '';
		for (const [card] of panel.matchAll(CARD)) {
			const listed = text(card.match(NAME)?.[1] ?? '');
			if (!listed) continue;
			const name = STORED_AS[listed.toLowerCase()] ?? listed;
			if (seen.has(name.toLowerCase())) continue;
			seen.add(name.toLowerCase());
			const year = text(card.match(STATUS)?.[1] ?? '').match(YEAR)?.[1];
			companies.push({
				name,
				category: [strategy, area, year ? `Invested ${year}` : ''].filter(Boolean).join(', '),
				url: PAGE_URL
			});
		}
	}

	if (companies.length === 0) {
		throw new Error(`innogest: no companies on ${PAGE_URL}`);
	}
	// the venture fund is the one innogest ran, and must not go missing behind the rest
	if (!companies.some((c) => c.category.startsWith('Venture Capital'))) {
		throw new Error("innogest: the venture fund's panel moved");
	}

	return companies;
}
