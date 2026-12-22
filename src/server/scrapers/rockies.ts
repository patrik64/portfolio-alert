import { request } from 'node:https';
import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://rockiesventurefund.com/portfolio';
// since the night of 2026-12-21 cloudflare puts its challenge in front of every
// page for the deployment's fetch and for curl, but lets the app's own name
// through node's https module, as it does for possible and samsung next
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// a gohighlevel page builder, which renders the portfolio as a run of heading
// blocks in pairs: the company's name, set bold and coloured, then the sector
// it works in, set plain. so a bold heading opens a company and the plain one
// after it says what the company does.
//
// nothing on the page links out — there are no external links at all — so no
// addresses are recorded. the fund marks no exits.

const HEADING = /class="c-sub-heading c-wrapper"[\s\S]*?<h2>([\s\S]*?)<\/h2>/g;
const BOLD = /<strong>/;

const unescape = (s: string) =>
	s
		.replace(/&#0?39;|&apos;|&#8217;/g, "'")
		.replace(/&#0?38;|&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&nbsp;/g, ' ');

const clean = (s: string) =>
	unescape(s.replace(/<[^>]+>/g, ''))
		.replace(/\s+/g, ' ')
		.trim();

function fetchText(url: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const req = request(url, { headers: { 'User-Agent': UA } }, (res) => {
			const chunks: Buffer[] = [];
			res.on('data', (chunk: Buffer) => chunks.push(chunk));
			res.on('error', reject);
			res.on('end', () => {
				if (res.statusCode === 200) return resolve(Buffer.concat(chunks).toString('utf8'));
				// the dashboard should say what it is rather than show a bare status
				const refusal = res.headers['cf-mitigated'] ? ", cloudflare's challenge" : '';
				reject(new Error(`Failed to fetch ${url}: ${res.statusCode}${refusal}`));
			});
		});
		req.setTimeout(30_000, () => req.destroy(new Error(`rockies: ${url} did not answer in 30 s`)));
		req.on('error', reject);
		req.end();
	});
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const html = await fetchText(PAGE_URL);

	const headings = [...html.matchAll(HEADING)].map((m) => ({
		text: clean(m[1]),
		isName: BOLD.test(m[1])
	}));

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < headings.length; i++) {
		const heading = headings[i];
		if (!heading.isName || !heading.text || seen.has(heading.text)) continue;
		seen.add(heading.text);
		const next = headings[i + 1];
		companies.push({
			name: heading.text,
			category: next && !next.isName ? next.text : '',
			url: ''
		});
	}

	if (companies.length === 0) {
		throw new Error('rockies: no companies on the portfolio page');
	}

	return companies;
}
