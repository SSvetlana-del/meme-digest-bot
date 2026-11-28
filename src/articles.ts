import { load } from 'cheerio';
import type { Source } from './types.js';
import { extractArticleImages } from './article-images.js';

export interface FetchOptions { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> }
export type ArticleFetcher = (url: string, maxBytes?: number, timeoutMs?: number, options?: FetchOptions) => Promise<{ bytes: Uint8Array; type: string; url: string }>;
export interface ArticleCandidate {
  title: string;
  url: string;
  /** Only an actual news RSS publication date, never a web-search crawl/index date. */
  publishedAt?: string;
  publisherURL?: string;
  snippet?: string;
}
export interface ExtractedArticle { title: string; text: string; publishedAt?: string; canonicalURL?: string }
function compact(value: string) { return value.replace(/\s+/g, ' ').trim(); }
function dateValue(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return undefined;
  const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}
/** Publisher metadata establishes publication, while dateModified alone does not. */
export function extractArticle(html: string): ExtractedArticle {
  const $ = load(html); const jsonArticles: Record<string, unknown>[] = [];
  function collect(value: unknown): void {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    const types = Array.isArray(record['@type']) ? record['@type'] : [record['@type']];
    if (types.some(t => typeof t === 'string' && /Article|NewsArticle|BlogPosting|ReportageNewsArticle/i.test(t))) jsonArticles.push(record);
    if (record['@graph']) collect(record['@graph']);
    if (record.mainEntity) collect(record.mainEntity);
  }
  $('script[type="application/ld+json"]').each((_, el) => { try { collect(JSON.parse($(el).text())); } catch { /* malformed publisher JSON-LD */ } });
  const article = jsonArticles.find(x => typeof x.articleBody === 'string') || jsonArticles[0];
  const publishedAt = dateValue(article?.datePublished)
    || dateValue($('meta[property="article:published_time"]').attr('content'))
    || dateValue($('meta[name="datePublished"],meta[itemprop="datePublished"]').attr('content'))
    || dateValue($('time[itemprop="datePublished"]').attr('datetime'));
  const title = compact(String(article?.headline || $('meta[property="og:title"]').attr('content') || $('h1').first().text() || $('title').text())).slice(0, 400);
  const canonical = $('link[rel="canonical"]').attr('href');
  $('script,style,nav,header,footer,aside,noscript,form,[role="navigation"],.comments,#comments,.cookie-banner,.cookie-notice,.cookies,.cookie,.advertisement,.ads').remove();
  let text = typeof article?.articleBody === 'string' ? compact(article.articleBody) : '';
  if (text.length < 240) {
    const candidates = ['[itemprop="articleBody"]', '.article__body', '.article-content', '.post-content', '.tm-article-body', '.entry-content', 'article', 'main'];
    let best = '';
    for (const selector of candidates) {
      $(selector).each((_, el) => {
      const paragraphs = $(el).find('p,h2,h3,figcaption,blockquote,li').map((_, p) => compact($(p).text())).get().filter(t => t.length > 15).join('\n');
      const candidate = paragraphs || compact($(el).text()); if (candidate.length > best.length) best = candidate;
      });
      if (best.length >= 240) break;
    }
    text = best;
  }
  return { title, text: text.slice(0, 14_000), publishedAt, canonicalURL: canonical?.startsWith('https://') ? canonical : undefined };
}
export function isRecentPublication(value: string, now: Date, days: number): boolean {
  const age = now.getTime() - new Date(value).getTime();
  return Number.isFinite(age) && age >= -86_400_000 && age <= days * 86_400_000;
}
export function decodeLegacyGoogleURL(url: string): string | undefined {
  const token = new URL(url).pathname.split('/').at(-1) || '';
  if (!/^[A-Za-z0-9_-]+$/.test(token) || token.length > 3000) return undefined;
  const bytes = Buffer.from(token, 'base64url').toString('latin1');
  return bytes.match(/https:\/\/[^\x00-\x20\x7f-\xff]+/)?.[0];
}
export function parseGoogleRPC(text: string): string | undefined {
  // batchexecute is an XSSI-prefixed sequence of JSON chunks, not a single JSON object.
  for (const line of text.split('\n')) {
    try {
      const chunk = JSON.parse(line);
      if (!Array.isArray(chunk)) continue;
      for (const entry of chunk) {
        if (!Array.isArray(entry) || entry[1] !== 'Fbv4je' || typeof entry[2] !== 'string') continue;
        const result = JSON.parse(entry[2]);
        if (Array.isArray(result) && result[0] === 'garturlres' && typeof result[1] === 'string' && result[1].startsWith('https://')) return result[1];
      }
    } catch { /* chunk length/XSSI lines are not JSON */ }
  }
  return undefined;
}
async function publisherURL(candidate: ArticleCandidate, fetcher: ArticleFetcher, timeout: () => number): Promise<string> {
  const current = new URL(candidate.url);
  if (current.hostname !== 'news.google.com') return candidate.url;
  const legacy = decodeLegacyGoogleURL(candidate.url); if (legacy) return legacy;
  const articleId = current.pathname.split('/').at(-1)!;
  const page = await fetcher(candidate.url, 1_200_000, timeout());
  if (new URL(page.url).hostname !== 'news.google.com') return page.url;
  const $ = load(Buffer.from(page.bytes).toString('utf8'));
  const timestamp = $('[data-n-a-ts]').first().attr('data-n-a-ts');
  const signature = $('[data-n-a-sg]').first().attr('data-n-a-sg');
  if (!timestamp || !signature) throw new Error('Google News publisher resolution unavailable');
  const request = ['garturlreq', [['X', 'X', ['X', 'X'], null, null, 1, 1, 'US:en', null, 1, null, null, null, null, null, 0, 1], 'X', 'X', 1, [1, 1, 1], 1, 1, null, 0, 0, null, 0], articleId, Number(timestamp), signature];
  const body = new URLSearchParams({ 'f.req': JSON.stringify([[['Fbv4je', JSON.stringify(request), null, 'generic']]]) }).toString();
  const rpc = await fetcher('https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je', 200_000, timeout(), {
    method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
  });
  const resolved = parseGoogleRPC(Buffer.from(rpc.bytes).toString('utf8'));
  if (!resolved) throw new Error('Google News did not resolve the publisher URL');
  if (candidate.publisherURL) {
    const expected = new URL(candidate.publisherURL).hostname.replace(/^www\./, '');
    const actual = new URL(resolved).hostname.replace(/^www\./, '');
    if (actual !== expected && !actual.endsWith('.' + expected)) throw new Error('Google News publisher mismatch');
  }
  return resolved;
}
/** One article has a hard wall-clock budget, including resolving the publisher. */
export async function enrichArticle(candidate: ArticleCandidate, fetcher: ArticleFetcher, now: Date, days: number, budgetMs = 28_000): Promise<Source> {
  const deadline = Date.now() + budgetMs;
  const timeout = () => { const remaining = deadline - Date.now(); if (remaining < 500) throw new Error('Article budget exhausted'); return Math.min(10_000, remaining); };
  const url = await publisherURL(candidate, fetcher, timeout);
  const response = await fetcher(url, 1_500_000, timeout());
  if (!/text\/html|application\/xhtml\+xml/i.test(response.type)) throw new Error('Publisher did not serve an HTML article');
  const extracted = extractArticle(Buffer.from(response.bytes).toString('utf8'));
  if (extracted.text.length < 240) throw new Error('Publisher article body unavailable');
  // Prefer explicit original publisher date. Never turn an old article fresh using dateModified.
  const publication = extracted.publishedAt || candidate.publishedAt;
  if (!publication || !isRecentPublication(publication, now, days)) throw new Error('Publisher publication date is missing or outside freshness window');
  return { id: '', title: extracted.title || candidate.title, url: response.url, publishedAt: publication,
    accessedAt: now.toISOString(), excerpt: extracted.text, images: extractArticleImages(Buffer.from(response.bytes).toString('utf8'), response.url) };
}
