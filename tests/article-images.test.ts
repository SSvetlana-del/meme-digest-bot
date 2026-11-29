import { describe, expect, it, vi } from 'vitest';
import { extractArticleImages, preferOriginalImages } from '../src/article-images.js';
import type { ArticleFetcher } from '../src/articles.js';
const pageURL = 'https://www.iguides.ru/blogs/itmems/memy/';
const fixture = `<html><head><meta property="og:image" content="https://example.com/social-cover.png"></head><body>
<header><img src="/logo.png" alt="Site logo"></header><article><img src="/avatar.png" class="avatar" alt="Author avatar">
<div itemprop="articleBody"><p>Слон PHP против банана. Банан можно съесть. <a href="https://turnoff.us/geek/php-vs-banana/">PHP vs banana</a> (2024).</p>
<img src="/php.jpg"><p>Комикс «php vs banana» (9 марта 2024 года). Автор: Daniel Stori, источник: turnoff.us, лицензия <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a></p>
<p>Дверь заперта, ключ под ковриком. Так выглядят приватные методы Python. <a href="https://turnoff.us/geek/python-private-methods/">Python private methods</a> (2017).</p>
<img data-src="/python.png" src="/pixel.gif"><p>Комикс «python private methods» (6 июня 2017 года). Автор: Daniel Stori, источник: turnoff.us, лицензия <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0</a></p>
<div class="related"><img src="/diagram.jpg" alt="Unrelated language chart"></div></div></article></body></html>`;
describe('exact image-to-meme binding', () => {
  it('extracts actual memes from publisher article JSON instead of avatars and recommended cards',()=>{
    const data={slug:'job-meme-battle',content:[{kind:'feature',name:'faceoff-battle',config:{contestantsType:'imgWithTitle',contestants:[{contentUrl:'https://cdn.example/01.jpg'},{contentUrl:'https://cdn.example/02.jpg'}],articleData:{author:{image:'https://cdn.example/avatar.jpg'}}}}]};
    const html=`<main><img src="/avatar.jpg" alt="Автор статьи"><div class="recommended"><img src="/other.jpg" alt="Как закрыть ИП"></div></main><script type="application/json">${JSON.stringify(data)}</script>`;
    const images=extractArticleImages(html,'https://publisher.example/job-meme-battle/');
    expect(images.map(i=>i.url)).toEqual(['https://cdn.example/01.jpg','https://cdn.example/02.jpg']);expect(images.every(i=>i.needsVisualAnalysis)).toBe(true);
    expect(extractArticleImages(html,'https://publisher.example/other-article/').some(i=>i.url==='https://cdn.example/01.jpg')).toBe(false);
  });
  it('never evaluates executable scripts and rejects unsafe embedded image URLs',()=>{
    const data={slug:'article',content:[{kind:'feature',name:'faceoff-battle',config:{contestantsType:'imgWithTitle',contestants:[{contentUrl:'javascript:alert(1)'},{contentUrl:'http://cdn.example/a.jpg'},{contentUrl:'https://user:password@cdn.example/a.jpg'}]}}]};
    const html=`<script>throw new Error('never execute')</script><script type="application/json">${JSON.stringify(data)}</script>`;
    expect(extractArticleImages(html,'https://publisher.example/article/')).toEqual([]);
  });
  it('marks repeated or captionless image descriptions for reading rather than inventing scenes',()=>{
    const html='<article><figure><img src="/1.jpg" alt="Общее вступление про работу"></figure><figure><img src="/2.jpg" alt="Общее вступление про работу"></figure></article>';
    const images=extractArticleImages(html,pageURL);expect(images).toHaveLength(2);expect(images.every(i=>i.needsVisualAnalysis)).toBe(true);
  });
  it('extracts the actual article images and binds each to its own joke and original link', () => {
    const images = extractArticleImages(fixture, pageURL);
    expect(images).toHaveLength(2);
    expect(images[0]).toMatchObject({ id: 'img1', title: 'PHP vs banana', url: 'https://www.iguides.ru/php.jpg', sourceUrl: 'https://turnoff.us/geek/php-vs-banana/', author: 'Daniel Stori', license: 'CC BY-NC-SA 4.0' });
    expect(images[0]!.context).toContain('Банан можно съесть');
    expect(images[0]!.context).not.toContain('ключ под ковриком');
    expect(images[1]).toMatchObject({ id: 'img2', title: 'Python private methods', url: 'https://www.iguides.ru/python.png', sourceUrl: 'https://turnoff.us/geek/python-private-methods/', author: 'Daniel Stori', license: 'CC BY-NC-SA 4.0' });
    expect(images[1]!.context).toContain('ключ под ковриком');
    expect(images[1]!.context).not.toContain('Банан можно съесть');
  });
  it('keeps stable candidate IDs when the same article is re-parsed', () => {
    expect(extractArticleImages(fixture, pageURL)).toEqual(extractArticleImages(fixture, pageURL));
  });
  it('does not invent a license or author for an uncredited image', () => {
    const [image] = extractArticleImages('<article><figure><img src="/meme.jpg" alt="Specific meme title"><figcaption>An actual caption about the meme.</figcaption></figure></article>', pageURL);
    expect(image).toMatchObject({ license: 'Не указана', author: 'Не указан', sourceUrl: pageURL });
  });
  it('rejects data/script URLs, decorative small images, and navigation-only pages', () => {
    const html = '<article><img src="javascript:alert(1)" alt="A meme"><img src="data:image/png,x" alt="A meme"><img src="/small.png" width="24" height="24" alt="A meme"></article>';
    expect(extractArticleImages(html, pageURL)).toEqual([]);
    expect(extractArticleImages('<nav><img src="/header.jpg" alt="Logo"></nav>', pageURL)).toEqual([]);
  });
  it('resolves only the exact linked comic and preserves local context and attribution', async () => {
    const [image] = extractArticleImages(fixture, pageURL);
    const html = '<html><article><img src="/image/en/php-vs-banana.jpeg" alt="php vs banana geek comic"></article><footer>This work is licensed under <a href="http://creativecommons.org/licenses/by-nc-sa/4.0/">Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License</a>.</footer></html>';
    const fetcher = vi.fn<ArticleFetcher>().mockResolvedValue({ bytes: Buffer.from(html), type: 'text/html', url: image!.sourceUrl });
    const [original] = await preferOriginalImages([image!], fetcher);
    expect(original).toMatchObject({ id: 'img1', url: 'https://turnoff.us/image/en/php-vs-banana.jpeg', license: 'CC BY-NC-SA 4.0', author: 'Daniel Stori' });
    expect(original!.context).toContain('Банан можно съесть');
    expect(fetcher).toHaveBeenCalledWith('https://turnoff.us/geek/php-vs-banana/', 1_000_000, 8_000);
  });
  it('never replaces a comic with another image when the original page is unavailable or mismatched', async () => {
    const [image] = extractArticleImages(fixture, pageURL);
    const wrongPage = '<article><img src="/image/en/unrelated-comic.jpeg" alt="unrelated comic"></article>';
    const fetcher = vi.fn<ArticleFetcher>().mockResolvedValue({ bytes: Buffer.from(wrongPage), type: 'text/html', url: image!.sourceUrl });
    expect(await preferOriginalImages([image!], fetcher)).toEqual([image]);
    fetcher.mockRejectedValue(new Error('Timeout'));
    expect(await preferOriginalImages([image!], fetcher)).toEqual([image]);
  });
});
