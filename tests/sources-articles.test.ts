import { describe, expect, it, vi } from 'vitest';
import { decodeLegacyGoogleURL, enrichArticle, extractArticle, isRecentPublication, parseGoogleRPC, type ArticleFetcher } from '../src/articles.js';
import { candidateRelevance, expandSearchQueries, parseBingFeed, parseGoogleCandidates } from '../src/sources.js';
const now = new Date('2026-11-28T00:00:00Z');
const body = 'Слон PHP против банана: банан можно съесть, и он помогает от судорог. Комикс turnoff.us сравнивает язык программирования с фруктом. Автор — программист Даниэль Стори. Комикс php vs banana появился 9 марта 2024 года. В статье от ноября 2026 года автор снова приводит эту шутку как пример мемов программистов.';
const publisherHTML = (date = '2026-11-18T14:02:08Z') => `<html><head><meta property="article:published_time" content="${date}"><meta property="og:title" content="Мемы про языки программирования"><link rel="canonical" href="https://example.com/memes"></head><body><nav>Служебная навигация</nav><article><h1>Мемы про языки программирования</h1><p>${body}</p></article><footer>Подписывайтесь</footer></body></html>`;
const response = (html: string, url = 'https://example.com/memes') => ({ bytes: Buffer.from(html), type: 'text/html; charset=utf-8', url });
describe('article extraction and publication evidence', () => {
  it('extracts article text beyond the headline and excludes navigation', () => {
    const extracted = extractArticle(publisherHTML());
    expect(extracted.title).toBe('Мемы про языки программирования');
    expect(extracted.text).toContain('9 марта 2024 года');
    expect(extracted.text).not.toContain('Служебная навигация');
    expect(extracted.publishedAt).toBe('2026-11-18T14:02:08.000Z');
  });
  it('extracts nested JSON-LD articles without treating dateModified as datePublished', () => {
    const html = `<script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'NewsArticle', headline: 'История мема', articleBody: body, dateModified: '2026-11-27T00:00:00Z' }] })}</script>`;
    expect(extractArticle(html)).toMatchObject({ title: 'История мема', text: body });
    expect(extractArticle(html).publishedAt).toBeUndefined();
  });
  it('keeps original publisher date over recent RSS date and rejects old sources', async () => {
    const fetcher = vi.fn<ArticleFetcher>().mockResolvedValue(response(publisherHTML('2024-03-09T00:00:00Z')));
    await expect(enrichArticle({ title: 'Свежая запись RSS', url: 'https://example.com/memes', publishedAt: '2026-11-27T00:00:00Z' }, fetcher, now, 30)).rejects.toThrow('outside freshness');
  });
  it('never treats undated direct web-search pages as fresh', async () => {
    const fetcher = vi.fn<ArticleFetcher>().mockResolvedValue(response(publisherHTML().replace(/<meta property="article:published_time"[^>]+>/, '')));
    await expect(enrichArticle({ title: 'Мемы', url: 'https://example.com/memes' }, fetcher, now, 30)).rejects.toThrow('publication date');
  });
  it('uses a recent RSS publication only when publisher date metadata is absent', async () => {
    const fetcher = vi.fn<ArticleFetcher>().mockResolvedValue(response(publisherHTML().replace(/<meta property="article:published_time"[^>]+>/, '')));
    const source = await enrichArticle({ title: 'Мемы', url: 'https://example.com/memes', publishedAt: '2026-11-18T14:02:08Z' }, fetcher, now, 30);
    expect(source.excerpt).toContain('Даниэль Стори');
    expect(source.url).toBe('https://example.com/memes');
    expect(source.publishedAt).toBe('2026-11-18T14:02:08Z');
  });
  it('checks both old and implausibly future publication timestamps', () => {
    expect(isRecentPublication('2026-11-18T00:00:00Z', now, 30)).toBe(true);
    expect(isRecentPublication('2024-03-09T00:00:00Z', now, 30)).toBe(false);
    expect(isRecentPublication('2027-01-01T00:00:00Z', now, 30)).toBe(false);
  });
});
describe('no-key search discovery and publisher resolution', () => {
  it('expands Russian IT slang into useful Russian and English search terms', () => {
    expect(expandSearchQueries(['мемы про айтишников'])).toContain('мемы программисты');
    expect(expandSearchQueries(['мемы про айтишников'])).toContain('programmer memes developer memes');
  });
  it('does not promote Bing search crawl pubDate to article publication', () => {
    expect(parseBingFeed('<rss><channel><item><title>Мемы</title><link>https://example.com/memes</link><pubDate>Fri, 27 Nov 2026 00:00:00 GMT</pubDate><description>Описание</description></item></channel></rss>')[0]).toMatchObject({ url: 'https://example.com/memes', snippet: 'Описание' });
    expect(parseBingFeed('<rss><channel><item><title>Мемы</title><link>https://example.com/memes</link><pubDate>Fri, 27 Nov 2026 00:00:00 GMT</pubDate></item></channel></rss>')[0]?.publishedAt).toBeUndefined();
  });
  it('retains trusted RSS publisher identity while resolving Google links', () => {
    const candidates = parseGoogleCandidates('<rss><channel><item><title>Мемы</title><link>https://news.google.com/rss/articles/example</link><pubDate>Fri, 27 Nov 2026 00:00:00 GMT</pubDate><source url="https://example.com">Publisher</source></item></channel></rss>', now);
    expect(candidates[0]).toMatchObject({ publisherURL: 'https://example.com', publishedAt: '2026-11-27T00:00:00.000Z' });
  });
  it('reads legacy URL encoding and modern batchexecute JSON chunks', () => {
    const url = 'https://example.com/memes';
    expect(decodeLegacyGoogleURL('https://news.google.com/rss/articles/' + Buffer.from('\x08\x13' + url + '\x00').toString('base64url'))).toBe(url);
    const rpc = `)]}'\n\n89\n${JSON.stringify([['wrb.fr', 'Fbv4je', JSON.stringify(['garturlres', url])]])}\n`;
    expect(parseGoogleRPC(rpc)).toBe(url);
  });
  it('resolves a modern Google News article to a real publisher body', async () => {
    const google = 'https://news.google.com/rss/articles/QU9feXFMX3Rlc3Q';
    const fetcher = vi.fn<ArticleFetcher>()
      .mockResolvedValueOnce(response('<div data-n-a-ts="123" data-n-a-sg="signature"></div>', google))
      .mockResolvedValueOnce({ ...response(JSON.stringify([['wrb.fr', 'Fbv4je', JSON.stringify(['garturlres', 'https://example.com/memes'])]])), type: 'application/json' })
      .mockResolvedValueOnce(response(publisherHTML()));
    const result = await enrichArticle({ title: 'Мемы', url: google, publisherURL: 'https://example.com', publishedAt: '2026-11-18T14:02:08Z' }, fetcher, now, 30);
    expect(result.url).toBe('https://example.com/memes');
    expect(result.excerpt).toContain('Комикс php vs banana');
    expect(fetcher.mock.calls[1]![3]).toMatchObject({ method: 'POST' });
  });
});

it('keeps job-search synonyms focused on interviews and resumes without broadening to office work',()=>{
 const queries=['мемы поиск работы 2026','мемы найм 2026','job search memes 2026'];
 const expanded=expandSearchQueries(queries);expect(expanded).toContain('мемы собеседование резюме');expect(expanded).toContain('job search interview memes');expect(expanded).toHaveLength(5);expect(expanded).toEqual(expect.arrayContaining(queries));
 expect(expandSearchQueries(['мемы про котов'])).toEqual(['мемы про котов']);
});
it('ranks memes about interviews above general office memes for a job-search request',()=>{
 const queries=['мемы про поиск работы'];
 const interview={title:'Мемы про собеседования и резюме',snippet:'Подборка для кандидатов',url:'https://example.com/interview'};
 const office={title:'Мемы про работу в офисе',snippet:'Коллеги, отпуск и дедлайны',url:'https://example.com/office'};
 expect(candidateRelevance(interview,queries)).toBeGreaterThan(candidateRelevance(office,queries));
});
