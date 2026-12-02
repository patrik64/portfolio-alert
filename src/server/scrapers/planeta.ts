import type { ScrapedCompany } from './types';

// /startups/ sends its visitors here since the redesign first seen on 2026-12-02
const PAGE_URL = 'https://planet-a.com/companies/';
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
// the host answered a run of the deployment's requests with a 429 one night
// (2026-10-30), gone by morning, so a refusal is waited out once
const RETRY_DELAY_MS = 10_000;

// wordpress: the companies page shows every company as a card that opens in
// place (<details class="company-card">), its name as the fund writes it
// ("120ft", "goodcarbon"; the old page wrote most in capitals, and names are
// matched without regard to case), a line about it, and a list of facts —
// its sector ("Manufacturing", the label of the filter its data-sectors
// names), its headquarters ("Stockholm, Sweden") and the stage the fund came
// in at ("Seed") — kept as tags, the city left out. under them, buttons to
// its site and to the fund's impact assessment of it; the site's is told
// apart by leading off the fund's site. the cards still to be filled ("coming
// soon") are left out. nothing marks an exit.

const CARD = /(?=<details\b[^>]*\bclass="company-card\b)/;
const NAME = /<h2\b[^>]*\bclass="company-name"[^>]*>([\s\S]*?)<\/h2>/;
const SECTORS = /\bdata-sectors="([^"]*)"/;
const FILTER = /<button\b[^>]*\bdata-sector="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g;
const FACT = /<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g;
const LINKS = /class="company-actions\b[\s\S]*?(?=<\/div>)/;
const HREF = /<a\b[^>]*\bhref="([^"]*)"/g;
const OWN_SITE = /^https?:\/\/(?:www\.)?planet-a\.com(?:[/?#]|$)/i;
const UNANNOUNCED = /^(?:coming soon|tba|stealth|unannounced)\b/i;
const UNSAID = /^(?:-|other|others|all|n\/a)$/i;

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

// two tags that differ only in case, spaces or hyphens
const same = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export async function scrape(): Promise<ScrapedCompany[]> {
	let resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (resp.status === 429) {
		await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
		resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	}
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	// the filters' labels, by the slug a card's data-sectors names
	const sectorLabels = new Map([...html.matchAll(FILTER)].map(([, slug, label]) => [slug, clean(label)]));

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	let withSite = 0;
	for (const card of html.split(CARD).slice(1)) {
		const name = clean(card.match(NAME)?.[1] ?? '');
		if (!name || UNANNOUNCED.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		// labels differ in their colon and spacing ("SECTOR: ", "HEADQUARTER:")
		const facts = new Map(
			[...card.matchAll(FACT)].map(([, label, value]) => [clean(label).replace(/[:\s]+$/, '').toLowerCase(), clean(value)])
		);
		const fact = (...labels: string[]) => labels.map((l) => facts.get(l)).find(Boolean) ?? '';
		const sectors = (card.match(SECTORS)?.[1] ?? '')
			.split(/\s+/)
			.filter(Boolean)
			.map((slug) => sectorLabels.get(slug) ?? '');
		// "Stockholm, Sweden" -> "Sweden"
		const country = fact('headquarters', 'headquarter').split(',').at(-1)?.trim() ?? '';
		const site =
			[...(card.match(LINKS)?.[0] ?? '').matchAll(HREF)]
				.map(([, href]) => unescape(href).trim())
				.find((href) => /^https?:\/\//i.test(href) && !OWN_SITE.test(href)) ?? '';
		if (site) withSite++;
		companies.push({
			name,
			category: [fact('sector'), ...sectors, country, fact('stage we invested', 'stage we invest')]
				.map(tag)
				// a sector and its filter may be spelled apart ("Bio-economy", "Bioeconomy")
				.filter((t, i, all) => t && !UNSAID.test(t) && all.findIndex((u) => same(u, t)) === i)
				.join(', '),
			url: site || PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error('planeta: no companies on the companies page — the markup moved');
	}
	// without the buttons every company would link the fund's page
	if (withSite === 0) {
		throw new Error("planeta: no company's card links its site — the markup moved");
	}

	return companies;
}
