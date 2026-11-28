import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/gigachat.js', () => ({ gigaJSON: vi.fn(), gigaText: vi.fn() }));
import { gigaJSON, gigaText } from '../src/gigachat.js';
import { moderateTopic, validatePost, validateResearchFacts, writePost, originFromEvidence } from '../src/agents.js';
import { parseNewsFeed, publicURL } from '../src/sources.js';
import type { Research, Source } from '../src/types.js';
const sources: Source[] = [
  { id: 's1', title: 'Мем первая история стал предметом обсуждения', excerpt: 'Мем первая история используют для шуток про офис.', url: 'https://example.com/a', publishedAt: '2026-11-27T00:00:00Z', accessedAt: '2026-11-28T00:00:00Z' },
  { id: 's2', title: 'Второй мем снова в новостях', excerpt: 'Второй мем применяют как реакцию на неожиданную новость.', url: 'https://example.com/b', publishedAt: '2026-11-27T00:00:00Z', accessedAt: '2026-11-28T00:00:00Z' },
];
for(const [index,s] of sources.entries())s.images=[{id:`s${index+1}-img1`,url:`https://images.example/meme-${index+1}.png`,title:s.title,context:s.excerpt,sourceUrl:s.url,author:'Author',license:'CC BY 4.0'}];
const meme = (i: number) => ({ name: `мем ${i}`, summary: 'Описание по источникам.', usage: 'Используется как реакция.', joke:'Комичное несоответствие ожиданию.', imageKeywords: ['meme'], sourceIds: [`s${i}`],imageIds:[`s${i}-img1`], evidence: [{ sourceId: `s${i}`, quote: sources[i-1]!.title }] });
describe('research safety and freshness', () => {
  it('keeps only dated recent evidence and strips markup', () => {
    const xml = '<rss><channel><item><title>Новый мем</title><link>https://example.com/a</link><pubDate>Fri, 27 Nov 2026 10:00:00 GMT</pubDate><description>&lt;b&gt;Описание&lt;/b&gt;</description></item><item><title>Old</title><link>https://example.com/b</link><pubDate>Mon, 01 Jan 2024 10:00:00 GMT</pubDate></item><item><title>Undated</title><link>https://example.com/c</link></item></channel></rss>';
    expect(parseNewsFeed(xml, new Date('2026-11-28T00:00:00Z'))).toMatchObject([{ title: 'Новый мем', publishedAt: '2026-11-27T10:00:00.000Z' }]);
  });
  it('rejects fabricated source IDs and quotations', () => {
    expect(() => validateResearchFacts({ memes: [meme(1), meme(2)] }, sources)).not.toThrow();
    expect(() => validateResearchFacts({ memes: [meme(1), { ...meme(2), sourceIds: ['invented'] }] }, sources)).toThrow();
    expect(() => validateResearchFacts({ memes: [meme(1), { ...meme(2), evidence: [{ sourceId: 's2', quote: 'Несуществующая точная цитата' }] }] }, sources)).toThrow();
  });
  it('accepts a single evidenced meme but rejects empty or duplicate inventions', () => {
    expect(() => validateResearchFacts({ memes: [meme(1)] }, sources)).not.toThrow();
    expect(() => validateResearchFacts({ memes: [] }, sources)).toThrow();
    expect(() => validateResearchFacts({ memes: [meme(1), meme(1)] }, sources)).toThrow();
  });
  it.each(['https://127.0.0.1/a', 'https://169.254.169.254/a', 'https://192.168.1.1/a', 'http://example.com/a', 'https://localhost/a', 'https://[::1]/a'])('rejects unsafe source %s', async url => {
    await expect(publicURL(url)).rejects.toThrow();
  });
});
describe('moderation and copywriting', () => {
  beforeEach(() => vi.clearAllMocks());
  it.each(['adult мемы', 'мемы про наркотики', 'NSFW', 'кокаин'])('rejects prohibited input %s before model call', async topic => {
    expect((await moderateTopic(topic)).allowed).toBe(false);
    expect(gigaJSON).not.toHaveBeenCalled();
  });
  it('uses semantic moderation for disguised topics', async () => {
    vi.mocked(gigaJSON).mockResolvedValueOnce({ allowed: false });
    expect((await moderateTopic('сомнительная тема')).allowed).toBe(false);
  });
  it('enforces Telegram caption length and hashtag count', () => {
    const good = 'Обзор двух мемов. '.repeat(7) + '\nКакой узнали? #мемы #интернет #обзор';
    expect(validatePost(good)).toBe(good);
    expect(() => validatePost(good+' https://example.org/source')).toThrow();
    expect(() => validatePost('a'.repeat(1025) + ' #a #b #c')).toThrow();
    expect(() => validatePost('a'.repeat(100) + ' #a')).toThrow();
  });
  it('retries invalid output once; keeps revision grounded in saved research', async () => {
    const post = 'мем 1 и мем 2. Суть первого и второго мема по проверенным публикациям. Дата появления не подтверждена. Какой узнали? #мемы #интернет #обзор';
    vi.mocked(gigaText).mockResolvedValueOnce('too short').mockResolvedValueOnce(post);
    vi.mocked(gigaJSON).mockResolvedValueOnce({ allowed: true }).mockResolvedValueOnce({ grounded: true });
    const research = { topic: 'офис', checkedAt: '2026-11-28', sources, memes: [{ ...meme(1), origin: 'Не подтверждено' }, { ...meme(2), origin: 'Не подтверждено' }] } satisfies Research;
    expect(await writePost(research, 'сделай короче', 'Старый текст')).toBe(post);
    expect(gigaText).toHaveBeenCalledTimes(2);
    expect(vi.mocked(gigaText).mock.calls[1]![1]).toMatchObject({ research, revision: 'сделай короче' });
  });
});

it('requires origin quotations to contain an explicit creation year, not just publication freshness', () => {
  const withOrigin = { ...meme(1), originEvidence: { sourceId: 's1', quote: sources[0]!.title } };
  expect(() => validateResearchFacts({ memes: [withOrigin, meme(2)] }, sources)).not.toThrow();
  expect(originFromEvidence(withOrigin,sources)).toContain('не подтверждена');
});
it('counts UTF-16 units conservatively for Telegram emoji captions', () => {
  expect(() => validatePost('😀'.repeat(510) + ' #мем #сеть #обзор')).toThrow();
});
