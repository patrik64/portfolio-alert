import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://group11.vc/';
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// a single page of the fund's own since the wordpress site went, first seen
// on 2026-12-01: /portfolio/ and the companies' pages are gone, and the home
// page's "companies we back" lists the portfolio, shorter than before, a card
// each — the company's name linking its site, the year the fund came in, its
// place on the cap table ("#1", or "Exited") and what the fund does there
// ("Board member | First check, largest investor."). the role before the bar
// is kept as a tag, as is an exit's note; nothing names a sector or a stage
// any more.
//
// the companies the old portfolio listed and this one leaves out stay stored
// as they were.

const CARD = /(?=<article\b[^>]*\bclass="home-company\b)/;
const NAME = /\bclass="company-wordmark"[^>]*>([\s\S]*?)<\/span>/;
const SITE = /<a\b[^>]*\bclass="company-link"[^>]*\bhref="(https?:\/\/[^"]+)"|<a\b[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*\bclass="company-link"/;
const FACT = /<dt>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/g;
const NOTE = /<span\b[^>]*\bclass="company-note"[^>]*>([\s\S]*?)<\/span>/;
const YEAR = /\b(?:19|20)\d{2}\b/;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;|&rsquo;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&amp;/g, '&');

const clean = (s: string) => unescape(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const card of html.split(CARD).slice(1)) {
		const end = card.indexOf('</article>');
		const item = end < 0 ? card : card.slice(0, end);
		const name = clean(item.match(NAME)?.[1] ?? '');
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const facts = new Map([...item.matchAll(FACT)].map(([, label, value]) => [clean(label).toLowerCase(), value]));
		const year = clean(facts.get('first investment') ?? '').match(YEAR)?.[0];
		const exited = /^exited$/i.test(clean(facts.get('cap table position') ?? ''));
		// "Board member | First check, largest investor." -> "Board member"; an
		// exited company's says how the fund came in instead, with how it got out
		// in a note: "NASDAQ: NAVN ($25/share, …)", "Acquired by Munich Re for $2.6B"
		const involvement = facts.get('our involvement') ?? '';
		const said = clean(involvement.replace(NOTE, ''));
		const role = said.includes('|') ? said.split('|')[0].trim() : '';
		const exit = clean(involvement.match(NOTE)?.[1] ?? '')
			.replace(/\s*\([^)]*\)/g, '')
			.replace(/\s+for\s+[$€£].*$/i, '')
			.replace(/\s*,\s*/g, ' / ')
			.trim();
		const site = item.match(SITE);
		companies.push({
			name,
			category: [role, exit, year ? `Invested ${year}` : '', exited ? 'Exited' : ''].filter(Boolean).join(', '),
			url: unescape(site?.[1] ?? site?.[2] ?? '') || `${PAGE_URL}#companies`
		});
	}

	if (companies.length === 0) {
		throw new Error('group11: no companies on the home page — the list moved');
	}

	return companies;
}
