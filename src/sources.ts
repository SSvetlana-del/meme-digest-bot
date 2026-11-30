import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { XMLParser } from 'fast-xml-parser';
import { EnvHttpProxyAgent, fetch as sourceFetch } from 'undici';
import type { ImageAsset, Source } from './types.js';
import { enrichArticle, type ArticleCandidate, type FetchOptions } from './articles.js';

const proxyDispatcher = process.env.HTTPS_PROXY || process.env.HTTP_PROXY ? new EnvHttpProxyAgent() : undefined;
const UA = 'MemeResearchBot/1.0 (source attribution; Telegram educational summaries)';
export const RECENCY_DAYS = Number(process.env.MEME_RECENCY_DAYS || 30);
if (!Number.isInteger(RECENCY_DAYS) || RECENCY_DAYS < 7 || RECENCY_DAYS > 90) throw new Error('MEME_RECENCY_DAYS must be between 7 and 90');
export function stripHTML(value: string): string {
  const entities: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' };
  const decoded = value.replace(/&(?:nbsp|amp|quot|apos|lt|gt);/g, x => entities[x] || ' ');
  return decoded.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function privateAddress(address: string): boolean {
  if (address.includes(':')) return /^(?:0*:)*0*:1$|^f[cd]|^fe[89ab]|^::ffff:/i.test(address) || address === '::';
  const [a, b] = address.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a === 169 && b === 254 || a === 172 && b! >= 16 && b! <= 31
    || a === 192 && b === 168 || a === 100 && b! >= 64 && b! <= 127 || a! >= 224;
}
export async function publicURL(raw: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.port && url.port !== '443') throw new Error('Unsafe source URL');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || isIP(host) && privateAddress(host)) throw new Error('Private source URL');
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(x => privateAddress(x.address))) throw new Error('Private source address');
  return url;
}
export async function fetchPublic(raw: string, maxBytes = 1_200_000, timeoutMs = 12_000, options: FetchOptions = {}): Promise<{ bytes: Uint8Array; type: string; url: string }> {
  let url = raw;
  const signal = AbortSignal.timeout(timeoutMs);
  for (let redirects = 0; redirects < 4; redirects++) {
    const checked = await publicURL(url);
    const response = await sourceFetch(checked, { dispatcher: proxyDispatcher, method: options.method || 'GET', body: options.body, headers: { 'User-Agent': UA, ...options.headers }, redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const target = response.headers.get('location');
      await response.body?.cancel();
      if (!target) throw new Error('Source redirected without location');
      url = new URL(target, checked).href; continue;
    }
    if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error(`Source unavailable (${response.status})`); }
    const size = Number(response.headers.get('content-length') || 0);
    if (size > maxBytes) { await response.body.cancel(); throw new Error('Source too large'); }
    const reader = response.body.getReader(); const parts: Uint8Array[] = []; let length = 0;
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; length += value.length;
        if (length > maxBytes) throw new Error('Source too large'); parts.push(value); }
    } finally { await reader.cancel(); }
    return { bytes: Buffer.concat(parts), type: response.headers.get('content-type') || '', url: checked.href };
  }
  throw new Error('Too many source redirects');
}
const parser = new XMLParser({ ignoreAttributes: false, processEntities: false, maxNestedTags: 100 });
export function parseNewsFeed(xml: string, now = new Date()): Source[] {
  const feed = parser.parse(xml); const raw = feed?.rss?.channel?.item;
  const entries = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return entries.flatMap((item: Record<string, unknown>) => {
    const date = new Date(String(item.pubDate || ''));
    const age = now.getTime() - date.getTime();
    if (!Number.isFinite(age) || age < -86_400_000 || age > RECENCY_DAYS * 86_400_000) return [];
    const url = String(item.link || '');
    if (!url.startsWith('https://')) return [];
    return [{ id: '', title: stripHTML(String(item.title || '')).slice(0, 400), url,
      publishedAt: date.toISOString(), accessedAt: now.toISOString(), excerpt: stripHTML(String(item.description || '')).slice(0, 2500) }];
  });
}
/** Bing web results are discovery only: their pubDate is a crawl date, not evidence of article freshness. */
export function parseBingFeed(xml: string): ArticleCandidate[] {
  const raw = parser.parse(xml)?.rss?.channel?.item;
  const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return items.flatMap((item: Record<string, unknown>) => {
    const url = String(item.link || '');
    return url.startsWith('https://') ? [{ title: stripHTML(String(item.title || '')), url, snippet: stripHTML(String(item.description || '')) }] : [];
  });
}
export function parseGoogleCandidates(xml: string, now = new Date()): ArticleCandidate[] {
  const recent = parseNewsFeed(xml, now); const raw = parser.parse(xml)?.rss?.channel?.item;
  const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return recent.map(source => {
    const item = items.find((x: Record<string, unknown>) => String(x.link || '') === source.url);
    const publisherURL = item?.source?.['@_url'];
    return { title: source.title, url: source.url, publishedAt: source.publishedAt, snippet: source.excerpt,
      publisherURL: typeof publisherURL === 'string' && publisherURL.startsWith('https://') ? publisherURL : undefined };
  });
}
const JOB_SEARCH=/поиск.{0,20}работ|собеседован|резюм|найм|рекрут|трудоустро|job[ -]*(?:search|hunt|interview)|hiring/i;
export function expandSearchQueries(queries: string[]): string[] {
  const cleaned = queries.map(q => q.trim()).filter(Boolean).slice(0, 3);
  if(queries.some(q=>JOB_SEARCH.test(q)))return [...new Set(['мемы собеседование резюме','job search interview memes',...cleaned])].slice(0,5);
  if (queries.some(q => /айтиш|программ|разработ|\bit\b|developer|programmer/i.test(q))) {
    return [...new Set(['мемы программисты', 'programmer memes developer memes', ...cleaned])].slice(0, 4);
  }
  return cleaned;
}
export function candidateRelevance(item:ArticleCandidate,queries:string[]):number{
 const value=(item.title+' '+item.snippet).toLowerCase();
 const programming=queries.some(q=>/айтиш|программ|разработ|\bit\b|developer|programmer/i.test(q));
 return (/мем|meme|комикс|comic/i.test(item.title)?3:0)
  +(queries.some(q=>JOB_SEARCH.test(q))&&JOB_SEARCH.test(value)?6:0)
  +(programming&&/айтиш|программ|разработ|developer|programmer/.test(value)?2:0)
  +(programming&&/баг|отлад|debug|код|coding/.test(value)?1:0);
}
export class SourceSearchError extends Error {
  constructor(public readonly phase: 'search' | 'articles', public readonly failed: number) {
    super(`Source ${phase} providers unavailable (${failed} failed requests)`); this.name = 'SourceSearchError';
  }
}
export async function searchNews(queries: string[], now = new Date()): Promise<Source[]> {
  const expanded = expandSearchQueries(queries); if (!expanded.length) return [];
  const tasks = expanded.map(async query => {
    const url = 'https://news.google.com/rss/search?' + new URLSearchParams({ q: query + ` when:${RECENCY_DAYS}d`, hl: 'ru', gl: 'RU', ceid: 'RU:ru' });
    const response = await fetchPublic(url, 1_200_000, 8_000);
    return parseGoogleCandidates(Buffer.from(response.bytes).toString('utf8'), now);
  });
  // Direct publisher discovery complements Google News' redirect URLs. Dates are checked on each publisher page.
  tasks.push(...expanded.map(async query => {
    const url = 'https://www.bing.com/search?' + new URLSearchParams({ q: query, format: 'rss' });
    const response = await fetchPublic(url, 500_000, 8_000);
    return parseBingFeed(Buffer.from(response.bytes).toString('utf8'));
  }));
  const searches = await Promise.allSettled(tasks);
  const failedSearches = searches.filter(r => r.status === 'rejected').length;
  if (failedSearches === searches.length) throw new SourceSearchError('search', failedSearches);
  const seen = new Set<string>();
  const candidates = searches.flatMap(r => r.status === 'fulfilled' ? r.value : []).filter(item => {
    if (!item.title || seen.has(item.url) || !/мем|meme|комикс|comic|шутк/i.test(item.title + ' ' + item.snippet)) return false;
    seen.add(item.url); return true;
  }).sort((a, b) => candidateRelevance(b,queries) - candidateRelevance(a,queries)).slice(0, 6);
  if (!candidates.length) return [];
  const articles = await Promise.allSettled(candidates.map(candidate => enrichArticle(candidate, fetchPublic, now, RECENCY_DAYS)));
  const good = articles.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
  if (!good.length && articles.every(r => r.status === 'rejected')) throw new SourceSearchError('articles', articles.length);
  const urls = new Set<string>(); let remaining = 24_000;
  return good.filter(source => !urls.has(source.url) && Boolean(urls.add(source.url)))
    .flatMap(source => {
      if (remaining < 240) return [];
      const excerpt = source.excerpt.slice(0, Math.min(6000, remaining)); remaining -= excerpt.length;
      return [{ ...source, excerpt }];
    }).map((source, i) => ({ ...source, id: `s${i + 1}`,images:source.images?.map(image=>({...image,id:`s${i+1}-${image.id}`})) }));
}

interface WikiImage {
  title?: string;
  imageinfo?: Array<{ thumburl?: string; url?: string; descriptionurl?: string; mime?: string; extmetadata?: Record<string, { value?: string }> }>;
}
export async function searchWikimedia(query: string): Promise<ImageAsset[]> {
  const url = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ action: 'query', format: 'json',
    generator: 'search', gsrsearch: query, gsrnamespace: '6', gsrlimit: '8', prop: 'imageinfo',
    iiprop: 'url|mime|extmetadata', iiurlwidth: '1280' });
  const r = await fetchPublic(url); const payload = JSON.parse(Buffer.from(r.bytes).toString('utf8'));
  const pages = Object.values(payload.query?.pages || {}) as WikiImage[];
  return pages.flatMap(page => {
    const info = page.imageinfo?.[0]; const meta = info?.extmetadata || {};
    const assetURL = info?.thumburl || info?.url;
    const license = stripHTML(meta.LicenseShortName?.value || '');
    const sourceURL = info?.descriptionurl;
    if (!assetURL || !sourceURL || !/^https:\/\/upload\.wikimedia\.org\//.test(assetURL)
      || !/^https:\/\/commons\.wikimedia\.org\//.test(sourceURL)
      || !/^(CC ?0|CC BY|Public domain)/i.test(license) || !['image/jpeg', 'image/png'].includes(info?.mime || '')) return [];
    return [{ url: assetURL, sourceUrl: sourceURL, title: stripHTML(page.title || 'Wikimedia Commons').replace(/^File:/, ''),
      author: stripHTML(meta.Artist?.value || meta.Credit?.value || 'См. страницу файла').slice(0, 200), license, contextual: true }];
  });
}
export async function downloadImage(asset: ImageAsset): Promise<{ bytes: Uint8Array; contentType: string }> {
  // URL must already be bound to publisher image evidence by the orchestrator.
  await publicURL(asset.url);
  const result = await fetchPublic(asset.url, 8_000_000);
  if (!/^image\/(jpeg|png)(?:;|$)/.test(result.type)) throw new Error('Unsupported image type');
  return { bytes: result.bytes, contentType: result.type.split(';')[0]! };
}
