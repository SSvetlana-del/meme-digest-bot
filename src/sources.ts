import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { XMLParser } from 'fast-xml-parser';
import { EnvHttpProxyAgent, fetch as sourceFetch } from 'undici';
import type { ImageAsset, Source } from './types.js';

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
export async function fetchPublic(raw: string, maxBytes = 1_200_000): Promise<{ bytes: Uint8Array; type: string; url: string }> {
  let url = raw;
  for (let redirects = 0; redirects < 4; redirects++) {
    const checked = await publicURL(url);
    const response = await sourceFetch(checked, { dispatcher: proxyDispatcher, headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(12_000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const target = response.headers.get('location');
      await response.body?.cancel();
      if (!target) throw new Error('Source redirected without location');
      url = new URL(target, checked).href; continue;
    }
    if (!response.ok || !response.body) throw new Error(`Source unavailable (${response.status})`);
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
export async function searchNews(queries: string[], now = new Date()): Promise<Source[]> {
  const results = await Promise.allSettled(queries.slice(0, 3).map(async query => {
    const url = 'https://news.google.com/rss/search?' + new URLSearchParams({ q: query + ` when:${RECENCY_DAYS}d`, hl: 'ru', gl: 'RU', ceid: 'RU:ru' });
    const r = await fetchPublic(url); return parseNewsFeed(Buffer.from(r.bytes).toString('utf8'), now);
  }));
  const seen = new Set<string>();
  return results.flatMap(r => r.status === 'fulfilled' ? r.value : []).filter(s => {
    if (!s.title || seen.has(s.title.toLowerCase())) return false; seen.add(s.title.toLowerCase()); return true;
  }).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 18).map((s, i) => ({ ...s, id: `s${i + 1}` }));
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
      || !/^(CC (?:BY|0)|Public domain)/i.test(license) || !['image/jpeg', 'image/png'].includes(info?.mime || '')) return [];
    return [{ url: assetURL, sourceUrl: sourceURL, title: stripHTML(page.title || 'Wikimedia Commons').replace(/^File:/, ''),
      author: stripHTML(meta.Artist?.value || meta.Credit?.value || 'См. страницу файла').slice(0, 200), license, contextual: true }];
  });
}
export async function downloadImage(asset: ImageAsset): Promise<{ bytes: Uint8Array; contentType: string }> {
  if (!/^https:\/\/upload\.wikimedia\.org\//.test(asset.url)) throw new Error('Unsupported image provider');
  const result = await fetchPublic(asset.url, 8_000_000);
  if (!/^https:\/\/upload\.wikimedia\.org\//.test(result.url) || !/^image\/(jpeg|png)(?:;|$)/.test(result.type)) throw new Error('Unsupported image type');
  return { bytes: result.bytes, contentType: result.type.split(';')[0]! };
}
