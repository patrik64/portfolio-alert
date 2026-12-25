import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://intelligencevc.com/portfolio/';
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// a hand-made page, rebuilt in december 2026, all of it written out: a tile per
// company, linking its site, with the field it works in ("Diagnostics"), how the
// fund came to it — "Venture Capital" or "IV Accelerator" — a line about it, and
// its name only as the alt text of its logo. the field and the way in are kept as
// tags. nothing marks an exit. the first tile is the empty one the page's filters
// are drawn from, with "{{ c.name }}" for a name, and is left out.

const CARD = /<a class="tile"[^>]*>[\s\S]*?<\/a>/g;
const SITE = /^<a\b[^>]*\bhref="(https?:\/\/[^"]+)"/;
const NAME = /<img\b[^>]*\balt="([^"]*)"/;
// the tile's top line: the field, then the way in
const TOP = /<span\b[^>]*><span>([^<]*)<\/span><span>([^<]*)<\/span><\/span>/;
const TEMPLATE = /\{\{/;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&rsquo;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&');

const clean = (s: string) =>
	unescape(s.replace(/<[^>]*>/g, ' '))
		.replace(/\s+/g, ' ')
		.trim();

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
	for (const [card] of html.matchAll(CARD)) {
		const name = clean(card.match(NAME)?.[1] ?? '');
		if (!name || TEMPLATE.test(name) || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const top = card.match(TOP);
		companies.push({
			name,
			category: [tag(top?.[1] ?? ''), tag(top?.[2] ?? '')]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: card.match(SITE)?.[1] ?? ''
		});
	}

	if (companies.length === 0) {
		throw new Error('intelligence: no companies on the portfolio page');
	}

	return companies;
}
