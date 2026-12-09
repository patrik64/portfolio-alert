import { request } from 'node:https';
import type { ScrapedCompany } from './types';

const BASE_URL = 'https://www.picksandshovelsvc.com';
const PAGE_URL = `${BASE_URL}/`;
// cloudflare in front of the site answers the deployment's fetch with a 403 and a
// laptop's with the page, as it did on the night of 2026-12-08. shorooq's and
// samsung next's cloudflare let the app's own name through node's https module,
// so that is how it is asked
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// a client-rendered vite app since the next.js site went (first seen on
// 2026-12-08): the served page keeps an empty grid, and the portfolio is
// baked into the javascript bundle, whose filename carries a build hash and so
// is read from the page on every scrape. the bundle lists the sectors ("AI
// infra & dev tools", "Financial rails"), each an id and a name, and then the
// companies, one record each: {no:`001`,name:`Mastra`,site:…,layer:`infra`,
// stage:`Pre-seed`,angel:!1,line:…}, with acquired:!0 on one the fund has
// seen bought. the sector, the stage, an angel investment and an acquisition
// are kept as tags, as the old page's cards gave them.

const BUNDLE = /<script\b[^>]*\btype="module"[^>]*\bsrc="(\/assets\/[^"]+\.js)"/;
// a string the minifier wrote in backticks or in double quotes
const STRING = String.raw`(?:\x60([^\x60]*)\x60|"((?:[^"\\]|\\.)*)")`;
const LAYER = new RegExp(String.raw`\{id:${STRING},name:${STRING}\}`, 'g');
const RECORD = /\{no:[^{}]*\}/g;
const field = (record: string, name: string) => {
	const m = record.match(new RegExp(String.raw`[{,]${name}:${STRING}`));
	return (m?.[1] ?? m?.[2] ?? '').replace(/\s+/g, ' ').trim();
};
const flag = (record: string, name: string) => new RegExp(String.raw`[{,]${name}:(?:!0|true)\b`).test(record);
const BLOCKED = /Sorry, you have been blocked|Attention Required! \| Cloudflare/;
const STEALTH = /^stealth\b/i;

// the category is comma-joined, so a label holding a comma would read as two
const tag = (s: string) => s.replace(/\s*,\s*/g, ' / ');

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
		req.setTimeout(30_000, () => req.destroy(new Error(`picksandshovels: ${url} did not answer in 30 s`)));
		req.on('error', reject);
		req.end();
	});
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const bundlePath = (await fetchText(PAGE_URL)).match(BUNDLE)?.[1];
	if (!bundlePath) {
		throw new Error('picksandshovels: no module bundle in the page');
	}
	const js = await fetchText(`${BASE_URL}${bundlePath}`);

	const layers = new Map(
		[...js.matchAll(LAYER)].map((m) => [m[1] ?? m[2] ?? '', tag((m[3] ?? m[4] ?? '').trim())])
	);

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const [record] of js.matchAll(RECORD)) {
		const name = field(record, 'name');
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const site = field(record, 'site');
		companies.push({
			name,
			category: [
				layers.get(field(record, 'layer')) ?? '',
				tag(field(record, 'stage')),
				flag(record, 'angel') ? 'Angel investment' : '',
				flag(record, 'acquired') ? 'Acquired' : ''
			]
				.filter(Boolean)
				.join(', '),
			url: /^https?:\/\//i.test(site) ? site : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error("picksandshovels: no companies in the bundle — the app was rebuilt");
	}

	return companies;
}
