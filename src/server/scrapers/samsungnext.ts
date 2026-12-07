import { request } from 'node:https';
import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://www.samsungnext.com/portfolio';
// cloudflare in front of the site answers the deployment's fetch with a 403 and a
// laptop's with the page, under the same browser's name, first on the night of
// 2026-12-04. shorooq's cloudflare did the same and let the app's own name through
// node's https module, so that is how it is asked
const UA = 'portfolio-alert/1.0 (+https://portfolio-alert.com)';

// webflow: the page's own collection list stops at webflow's hundred, and a
// script of the page's own puts a grid in its place, built from a file of
// all the companies on webflow's cdn, a name, a sector and a site each. the
// file's address is written into the script and changes with every upload,
// so it is read from the page; the page names two editions of the file, and
// the later wins there as here. since 2026-12-05 the grid is drawn by a
// site-wide script the page loads from a github repository through jsdelivr
// (site-footer.js, pinned to a commit), and that script names the file, now
// kept beside it in the repository ("data/pf-companies-v3.json", pinned to a
// commit of its own); when the page names no file, the scripts it loads from
// jsdelivr are read for one. a name's bracketed note is the company's
// former name, dropped as the page drops it. the catch-all "Others" sector
// is not kept as a tag.

const FILE =
	/https:\/\/(?:cdn\.prod\.website-files\.com\/[a-f0-9]+\/[a-f0-9]+_|cdn\.jsdelivr\.net\/gh\/[\w.-]+\/[\w.-]+@[\w.-]+\/(?:[\w-]+\/)*)pf-companies(?:-v(\d+))?\.json/g;
const SCRIPT = /<script\b[^>]*\bsrc="(https:\/\/cdn\.jsdelivr\.net\/gh\/[^"]+\.js)"/g;
const NOTE = /\s*\([^)]*\)/g;
const UNSAID = /^(?:-|other|others|all|n\/a)$/i;
const STEALTH = /^stealth\b/i;
const BLOCKED = /Sorry, you have been blocked|Attention Required! \| Cloudflare/;

interface Row {
	n?: unknown;
	s?: unknown;
	w?: unknown;
}

const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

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
		req.setTimeout(30_000, () => req.destroy(new Error(`samsungnext: ${url} did not answer in 30 s`)));
		req.on('error', reject);
		req.end();
	});
}

export async function scrape(): Promise<ScrapedCompany[]> {
	const html = await fetchText(PAGE_URL);
	const named = (text: string) =>
		[...text.matchAll(FILE)].map(([url, edition]) => ({ url, edition: Number(edition ?? 1) }));
	let files = named(html);
	if (files.length === 0) {
		const scripts = [...new Set([...html.matchAll(SCRIPT)].map((m) => m[1]))];
		files = (await Promise.all(scripts.map((url) => fetchText(url).catch(() => '')))).flatMap(named);
	}
	if (files.length === 0) {
		throw new Error('samsungnext: no portfolio file named in the page or its scripts — the markup moved');
	}
	const { url } = files.reduce((best, file) => (file.edition > best.edition ? file : best));
	const rows: unknown = JSON.parse((await fetchText(url)).replace(/^﻿/, ''));
	if (!Array.isArray(rows)) {
		throw new Error('samsungnext: the portfolio file is not a list');
	}

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const row of rows as Row[]) {
		const given = clean(row.n);
		const name = given.replace(NOTE, '').trim() || given;
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		const sector = clean(row.s);
		const site = clean(row.w);
		companies.push({
			name,
			category: UNSAID.test(sector) ? '' : sector,
			url: /^https?:\/\//i.test(site) ? site : ''
		});
	}

	if (companies.length === 0) {
		throw new Error('samsungnext: no companies in the portfolio file');
	}

	return companies;
}
