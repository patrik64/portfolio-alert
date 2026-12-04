import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://launchny.org/portfolio/';
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// wordpress, a wall of logos with no names, sectors or alt text — the sector
// filter counts live only in the filter widget. most tiles link to the
// company's own address, so their names come from that domain, with the
// logo's filename allowed to correct the spacing and capitals where it
// spells the domain out. a tile without a link has only its filename to go
// by: cleaned of the site's LaunchNY_ prefix, size suffixes, wordpress's
// mark for an image edited in place and the word logo, it serves as the
// name unless what is left is an upload hash, an email client's
// "thumbnail_…" or a single stock word, in which case the company cannot be
// named and the tile is left out.

const ITEM = 'class="portfolio--list-item"';
const SITE = /href="(https?:\/\/[^"]+)"/;
const IMAGE = /src="([^"]+)"/;
// verbs a company puts in front of its brand to get a free .com
const DECORATION = ['goto', 'get', 'try', 'use', 'join', 'with', 'trust', 'go', 'my'];
const SUBDOMAIN = /^(www|en|de|fr|es|it|pt|nl|uk|us|sg|in|corp|shop|about|info|site)$/i;
const SUFFIX = /^(co|com|or|ne|ac|go)$/i;
const MIN_BRAND = 3;
const JUNK = /^([0-9a-f]{8,}.*|thumbnail\b.*|green|logo|image|screenshot|)$/i;

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const capitalize = (s: string) =>
	s
		.split(' ')
		.filter(Boolean)
		.map((w) => (/^[a-z]/.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w))
		.join(' ');

function domainLabel(hostname: string): string {
	const parts = hostname.split('.').filter((p) => !SUBDOMAIN.test(p));
	if (parts.length < 2) return parts[0] ?? '';
	if (parts.length >= 3 && SUFFIX.test(parts[parts.length - 2])) return parts[parts.length - 3];
	return parts[parts.length - 2];
}

// the words the filename opens with, if together they spell the domain
function spelledOut(file: string, label: string): string {
	const words = file.split(/[^A-Za-z0-9]+/).filter(Boolean);
	let spelled = '';
	for (let i = 0; i < words.length; i += 1) {
		spelled += key(words[i]);
		if (spelled === label) return words.slice(0, i + 1).join(' ');
		if (!label.startsWith(spelled)) break;
	}
	return '';
}

// the logo's filename with the wall's own dressing taken off
const fileLabel = (src: string) =>
	decodeURIComponent(src.split('/').pop() ?? '')
		.replace(/\.\w+$/, '')
		.replace(/-\d+x\d+$/, '')
		.replace(/-e\d{9,}$/i, '')
		.replace(/^LaunchNY[-_]/i, '')
		.replace(/[-_]logo$/i, '')
		.replace(/[-_+]+/g, ' ')
		.trim();

export async function scrape(): Promise<ScrapedCompany[]> {
	const resp = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	// the host, flywheel, answers what it takes for a bot with a made-up
	// "Under Maintenance" page and the status 476 (x-fw-type: FLYWHEEL_BOT),
	// to every path, from a laptop and the deployment alike; first seen on
	// 2026-12-04, and nothing to be done but wait for it to lift
	if (resp.status === 476 || resp.headers.get('x-fw-type') === 'FLYWHEEL_BOT') {
		await resp.body?.cancel();
		throw new Error("launchny: the host's bot filter answers with its \"Under Maintenance\" page (476)");
	}
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${resp.status}`);
	}
	const html = await resp.text();

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const item of html.split(ITEM).slice(1)) {
		const site = item.match(SITE)?.[1] ?? '';
		const file = fileLabel(item.match(IMAGE)?.[1] ?? '');

		let name = '';
		if (site) {
			let label: string;
			try {
				label = domainLabel(new URL(site).hostname.toLowerCase());
			} catch {
				continue;
			}
			const bare = DECORATION.find(
				(d) => label.startsWith(d) && label.length - d.length >= MIN_BRAND
			);
			if (bare) label = label.slice(bare.length);
			name = capitalize(spelledOut(file, label) || label);
		} else if (!JUNK.test(file)) {
			name = capitalize(file);
		}
		if (!name || seen.has(key(name))) continue;
		seen.add(key(name));

		companies.push({ name, category: '', url: site });
	}

	if (companies.length === 0) {
		throw new Error('launchny: no companies on the portfolio page');
	}

	return companies;
}
