import type { ScrapedCompany } from './types';

const PAGE_URL = 'https://missionfund.vc/';
const UA =
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// a client-rendered vite app, rebuilt on replit (first seen on 2026-12-04):
// the served html is an empty shell, and the portfolio is baked into the
// javascript bundle, whose filename carries a build hash and so is read from
// the shell on every scrape. the page now shows the portfolio in two tabs, a
// table each: "Mission Fund", the fund's own companies, and "Selected past
// investments", the team's deals from before the fund. only the fund's tab is
// read. its companies are the bundle's records that carry their logo with
// them, {name:"Theker",logo:{src:…},desc,ceo,founderLinks:[…],url}; the past
// investments are written without one and given theirs later. a company the
// fund has sold says acquired:!0, kept as an exit. the old page's strip of
// logos mixed both, so the past investments stored from it stay stored as they
// were.

const BUNDLE = /<script[^>]*type="module"[^>]*src="([^"]+\.js)"/;
const RECORD = /\{name:"((?:[^"\\]|\\.)*)",logo:\{src:/g;
const STRING = String.raw`"((?:[^"\\]|\\.)*)"`;
const STEALTH = /^stealth\b/i;

// the record that opens at `start`, up to the brace that closes it; its
// strings may hold braces of their own
function recordAt(js: string, start: number): string {
	let depth = 0;
	for (let i = start; i < js.length; i++) {
		const ch = js[i];
		if (ch === '"' || ch === '`' || ch === "'") {
			for (i++; i < js.length && js[i] !== ch; i++) if (js[i] === '\\') i++;
		} else if (ch === '{') depth++;
		else if (ch === '}' && --depth === 0) return js.slice(start, i + 1);
	}
	return '';
}

// a javascript string's text, read with JSON.parse so an escaped letter
// ("\xe9") comes out as itself
const text = (s: string) => {
	try {
		return (JSON.parse(`"${s.replace(/\\x([0-9a-f]{2})/gi, '\\u00$1')}"`) as string).replace(/\s+/g, ' ').trim();
	} catch {
		return s.trim();
	}
};

export async function scrape(): Promise<ScrapedCompany[]> {
	const shell = await fetch(PAGE_URL, { headers: { 'User-Agent': UA } });
	if (!shell.ok) {
		throw new Error(`Failed to fetch ${PAGE_URL}: ${shell.status}`);
	}
	const bundlePath = (await shell.text()).match(BUNDLE)?.[1];
	if (!bundlePath) {
		throw new Error('mission: no module bundle in the page shell');
	}

	const bundleUrl = new URL(bundlePath, PAGE_URL).href;
	const resp = await fetch(bundleUrl, { headers: { 'User-Agent': UA } });
	if (!resp.ok) {
		throw new Error(`Failed to fetch ${bundleUrl}: ${resp.status}`);
	}
	const js = await resp.text();

	const companies: ScrapedCompany[] = [];
	const seen = new Set<string>();
	for (const match of js.matchAll(RECORD)) {
		const name = text(match[1]);
		if (!name || STEALTH.test(name) || seen.has(name.toLowerCase())) continue;
		seen.add(name.toLowerCase());
		// the record's own fields, without its logo's and its founders' links
		const own = recordAt(js, match.index ?? 0)
			.replace(/\blogo:\{[^}]*\}/, '')
			.replace(/\bfounderLinks:\[[^\]]*\]/, '');
		const url = text(own.match(new RegExp(`[{,]url:${STRING}`))?.[1] ?? '');
		const sold = /[{,]acquired:(?:!0|true)\b/.test(own);
		companies.push({
			name,
			category: sold ? 'Acquired, Exited' : '',
			url: /^https?:\/\//i.test(url) ? url : PAGE_URL
		});
	}

	if (companies.length === 0) {
		throw new Error("mission: no companies in the bundle's fund tab — the app was rebuilt");
	}

	return companies;
}
