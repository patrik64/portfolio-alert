import { request } from 'node:https';
import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://www.possible.ventures/portfolio';
// cloudflare in front of the site answers the deployment's fetch with a 403 and a
// laptop's with the page, as it did on the night of 2026-12-09. samsung next's and
// picks & shovels' cloudflare let the app's own name through node's https module,
// so that is how it is asked
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';
const BLOCKED = /Sorry, you have been blocked|Attention Required! \| Cloudflare/;

// webflow, redesigned (first seen on 2026-12-10): the portfolio is one list,
// the whole of it in the page with no paging, a row a company linking its own
// site ("#" for one not yet announced), with the date the fund came in, its
// name, how the fund got out where it did ("Exit", "IPO"), a line about it and
// its industries ("Resilience, Industrials"). the company pages the old grid
// linked are gone with it. the industries, the year and an exit are kept as
// tags. "Software and earlier", the industry of the fund's first, software
// years, is kept as "Software".
//
// the new list writes some companies otherwise than the old grid did, a few
// under the names they have taken since; each is kept under the name it was
// stored as, so it is not taken for new. on 2026-12-11 the list grew from 96
// rows to 125, nearly all of them holdings from 2011 to 2023 the fund had not
// shown before.
const STORED_AS: Record<string, string> = {
	'auriga space': 'Auriga',
	'buildxact us': 'Buildxact',
	coherence: 'Coherence Neuro (prev. Opto Bio)',
	enveda: 'Enveda Bioscience',
	'epoch bio': 'Epoch BioDesign',
	fable: 'Fable Food',
	// vectornator renamed itself linearity
	linearity: 'Vectornator',
	// prepo renamed itself prestocks
	prestocks: 'prePO',
	'rumi.ai': 'Rumi (prev. Waitroom)',
	'vs particle': 'VSPARTICLE',
	'xylo bio': 'Xylo Bio (prev. Psylo)'
};

const ROW = /(?=<div\b[^>]*role="listitem"[^>]*class="w-dyn-item")/;
const SITE = /<a\b[^>]*\bhref="([^"]*)"[^>]*\bclass="pv-row\b/;
const field = (name: string) => new RegExp(`class="pv-row-${name}\\b[^"]*"[^>]*>([\\s\\S]*?)<\\/div>`);
const NAME = field('n');
const DATE = field('year');
const OUT = field('out');
const INDUSTRY = field('ind');
const YEAR = /\b(?:19|20)\d{2}\b/;
const STEALTH = /^stealth\b/i;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;|&#x27;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&nbsp;/g, ' ')
		.replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
		.replace(/&#0?38;|&amp;/g, '&');

const clean = (s: string) => unescape(s.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

// "IPO" -> ["IPO", "Exited"]; "Exit" -> ["Exited"]
function outOf(out: string): string[] {
	if (/^ipo\b/i.test(out)) return ['IPO', 'Exited'];
	if (out) return ['Exited'];
	return [];
}

function fetchText(url: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const req = request(url, { headers: { 'User-Agent': UA } }, (res) => {
			const chunks: Buffer[] = [];
			res.on('data', (chunk: Buffer) => chunks.push(chunk));
			res.on('error', reject);
			res.on('end', () => {
				const body = Buffer.concat(chunks).toString('utf8');
				if (res.statusCode === 200) return resolve(body);
				// the dashboard should say what it is rather than show a bare status
				const refusal = res.headers['cf-mitigated']
					? ", cloudflare's challenge"
					: BLOCKED.test(body)
						? ", cloudflare's block page"
						: '';
				reject(new Error(`Failed to fetch ${url}: ${res.statusCode}${refusal}`));
			});
		});
		req.setTimeout(30_000, () => req.destroy(new Error(`possible: ${url} did not answer in 30 s`)));
		req.on('error', reject);
		req.end();
	});
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const html = await fetchText(PAGE_URL);

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const row of html.split(ROW).slice(1)) {
		const given = clean(row.match(NAME)?.[1] ?? '');
		const name = STORED_AS[given.toLowerCase()] ?? given;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const site = unescape(row.match(SITE)?.[1] ?? '').trim();
		const year = clean(row.match(DATE)?.[1] ?? '').match(YEAR)?.[0];
		companies.push({
			name,
			category: [
				...clean(row.match(INDUSTRY)?.[1] ?? '')
					.split(/\s*,\s*/)
					.map((industry) => (/^software and earlier$/i.test(industry) ? 'Software' : industry)),
				year ? `Invested ${year}` : '',
				...outOf(clean(row.match(OUT)?.[1] ?? ''))
			]
				.filter((t, i, all) => t && all.indexOf(t) === i)
				.join(', '),
			url: /^https?:\/\//i.test(site) ? site : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error('possible: no companies in the portfolio list — the markup moved');
	}

	return companies;
}
