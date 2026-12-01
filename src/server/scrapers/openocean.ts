import type { ScrapedCompany } from './types';

const BASE_URL = 'https://www.openocean.vc';
const PAGE_URL = `${BASE_URL}/portfolio`;
const BATCH_SIZE = 8;
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// an astro site since the move off webflow first seen on 2026-12-01: the
// portfolio page renders the whole portfolio at once, a tile each, its
// attributes naming the company's page (data-company), its themes
// (data-theme, "|"-joined) and whether the fund is still in it (data-status,
// "Active" or "Exited"), with the company's name and the year the fund came
// in on the tile. the tile no longer says where the company is or at what
// stage the fund came in, nor links its site; the company's own page does
// ("Visit website", "Investment stage"), and those pages are fetched in
// batches. a page that will not load costs its company the site and the stage
// only, and it links to its page here instead.

const TILE = /(?=<li\b[^>]*\bclass="portfolio-tile\b)/;
const ATTRS = /^<li\b([^>]*)>/;
const NAME = /\bclass="portfolio-tile_name"[^>]*>([\s\S]*?)<\/span>/;
const META = /\bclass="portfolio-tile_meta"[^>]*>([\s\S]*?)<\/span>/;
const SITE = /venture_info-label">\s*Visit website\s*<\/div>\s*<a\b[^>]*\bhref="(https?:\/\/[^"]+)"/;
const STAGE = /venture_info-label">\s*Investment stage\s*<\/div>\s*<div\b[^>]*>([\s\S]*?)<\/div>/;
const YEAR = /\b(?:19|20)\d{2}\b/;
const OWN_PAGE = /href="\/portfolio\/([a-z0-9-]+)"/g;
const STEALTH = /^stealth\b/i;

const text = (s: string) =>
	s
		.replace(/<[^>]+>/g, ' ')
		.replace(/&#0?38;|&amp;/g, '&')
		.replace(/&#0?39;|&#8217;|&#x27;|&rsquo;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&#8211;/g, '–')
		.replace(/&#8203;|&#x200b;|​/gi, '')
		.replace(/&nbsp;| /g, ' ')
		.replace(/\s+/g, ' ')
		.trim();

const attr = (attrs: string, name: string) => text(attrs.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? '');

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => s.replace(/\s*,\s*/g, ' / ');

async function fetchPage(url: string) {
	const resp = await fetch(url, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${url}: ${resp.status}`);
	}
	return resp.text();
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const html = await fetchPage(PAGE_URL);

	const tiles: { name: string; slug: string; themes: string[]; year: string; exited: boolean }[] = [];
	const seen = new Set<string>();
	for (const tile of html.split(TILE).slice(1)) {
		const attrs = tile.match(ATTRS)?.[1] ?? '';
		const name = text(tile.match(NAME)?.[1] ?? '');
		const slug = attr(attrs, 'data-company');
		if (!name || !slug || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		tiles.push({
			name,
			slug,
			themes: attr(attrs, 'data-theme').split('|').map(tag).filter(Boolean),
			year: text(tile.match(META)?.[1] ?? '').match(YEAR)?.[0] ?? '',
			exited: /^exited$/i.test(attr(attrs, 'data-status'))
		});
	}

	if (tiles.length === 0) {
		throw new Error('openocean: no companies found in the portfolio list');
	}

	// one page per company, and the sitemap lists them: a company the sitemap
	// knows that the page links nowhere — not as a tile, nor among the
	// highlights at its top (mysql is only there) — means the list is cut
	// short. the other way round proves nothing — a company can be on the
	// list before the sitemap carries its page (ubitium, added in 2026, was)
	const linked = new Set([...html.matchAll(OWN_PAGE)].map((m) => m[1]));
	const sitemap = await fetchPage(`${BASE_URL}/sitemap.xml`);
	for (const [, slug] of sitemap.matchAll(/<loc>[^<]*\/portfolio\/([^<\/]+?)\/?<\/loc>/g)) {
		if (!linked.has(slug)) {
			throw new Error(`openocean: ${slug} is in the sitemap but not listed`);
		}
	}

	const companies: ScrapedCompany[] = [];
	for (let i = 0; i < tiles.length; i += BATCH_SIZE) {
		const batch = tiles.slice(i, i + BATCH_SIZE);
		const pages = await Promise.all(batch.map(({ slug }) => fetchPage(`${PAGE_URL}/${slug}`).catch(() => '')));
		batch.forEach(({ name, slug, themes, year, exited }, j) => {
			const stage = text(pages[j].match(STAGE)?.[1] ?? '');
			companies.push({
				name,
				category: [...themes, tag(stage), year, exited ? 'Exited' : '']
					.filter((t, k, all) => t && all.indexOf(t) === k)
					.join(', '),
				url: text(pages[j].match(SITE)?.[1] ?? '') || `${PAGE_URL}/${slug}`
			});
		});
	}

	return companies;
}
