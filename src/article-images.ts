import { load, type CheerioAPI } from 'cheerio';
import type { SourceImage } from './types.js';
import type { ArticleFetcher } from './articles.js';
import {embeddedArticleImages} from './embedded-images.js';

function compact(value: string): string { return value.replace(/\s+/g, ' ').trim(); }
function httpsURL(value: string | undefined, pageURL: string): string | undefined {
  if (!value || /^(?:data|javascript|blob):/i.test(value)) return undefined;
  try { const url = new URL(value, pageURL); return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined; } catch { return undefined; }
}
function licenseName(href: string, label: string): string | undefined {
  let url: URL; try { url = new URL(href); } catch { return undefined; }
  if (!/^(?:www\.)?creativecommons\.org$/i.test(url.hostname)) return undefined;
  const match = url.pathname.match(/^\/licenses\/(by(?:-nc)?(?:-nd|-sa)?)\/(\d\.\d)\/?$/i);
  if (match) return `CC ${match[1]!.toUpperCase()} ${match[2]}`;
  if (/^\/publicdomain\/zero\/1\.0\/?$/.test(url.pathname)) return 'CC0 1.0';
  return /public domain/i.test(label) ? 'Public domain' : undefined;
}
function contextualLicense($: CheerioAPI, fragments: ReturnType<CheerioAPI>[]): string | undefined {
  for (const fragment of fragments) {
    const links = fragment.is('a') ? fragment : fragment.find('a[href]');
    for (const link of links.toArray()) {
      const node = $(link); const license = licenseName(node.attr('href') || '', node.text());
      if (license) return license;
    }
  }
  return undefined;
}
/** Extract only images inside the article body and bind each to its own local caption/paragraph. */
export function extractArticleImages(html: string, pageURL: string): SourceImage[] {
  const $ = load(html);
  const embedded=embeddedArticleImages($,pageURL);if(embedded.length)return embedded;
  let root = $('[itemprop="articleBody"]').first();
  if (!root.length) root = $('.article__body,.article-content,.post-content,.tm-article-body,.entry-content').first();
  if (!root.length) root = $('article').first();
  if (!root.length) root = $('main').first();
  if (!root.length) return [];
  root.find('script,style,nav,header,footer,aside,noscript,.related,.recommended,.article-middle,.comments,.avatar,.author-avatar,.social,.advertisement,.ads').remove();
  const images: SourceImage[] = []; const seen = new Set<string>();
  root.find('img').each((_, element) => {
    const image = $(element);
    if(image.parents().toArray().some(parent=>/avatar|userpic|comments?|related|recommend/i.test($(parent).attr('class')||'')))return;
    if (image.closest('nav,header,footer,aside,.avatar,.social,.logo').length) return;
    const metadata = [image.attr('alt'), image.attr('title'), image.attr('class')].join(' ');
    if (/avatar|(?:^|[\s/_-])logo(?:[\s/_.-]|$)|tracking|spacer|pixel|badge|social-icon|advert/i.test(metadata)) return;
    const width = Number(image.attr('width') || 0); const height = Number(image.attr('height') || 0);
    if ((width > 0 && width < 120) || (height > 0 && height < 100)) return;
    const srcset = image.attr('data-srcset') || image.attr('srcset');
    const largeSource = srcset?.split(',').map(part => part.trim().split(/\s+/)).sort((a, b) => Number.parseInt(b[1] || '0') - Number.parseInt(a[1] || '0'))[0]?.[0];
    const linkedFile = image.closest('a').attr('href');
    const raw = linkedFile && /\.(?:jpe?g|png|webp)(?:\?|$)/i.test(linkedFile) ? linkedFile
      : image.attr('data-original') || image.attr('data-src') || largeSource || image.attr('src');
    const url = httpsURL(raw, pageURL); if (!url || seen.has(url) || /(?:^|[\/_-])(?:logo|avatar|userpic|pixel|spacer)(?:[\/_.-]|$)/i.test(new URL(url).pathname)) return;
    const figure = image.closest('figure');
    const block = figure.length ? figure : image.closest('p,picture').length ? image.closest('p,picture') : image;
    const previous = block.prevAll('p,h2,h3,h4,blockquote').first();
    const following = block.nextAll('p,figcaption,h2,h3,h4,blockquote').first();
    const caption = figure.find('figcaption').first();
    const heading = block.prevAll('h2,h3,h4').first();
    const alt = compact(image.attr('alt') || image.attr('title') || '');
    // Paragraphs that contain another image belong to that image, not the current one.
    const previousText = previous.find('img').length ? '' : compact(previous.text());
    const followingText = following.find('img').length ? '' : compact(following.text());
    const captionText = compact(caption.text());
    const fragments = [caption, previous, following];
    const localLinks = fragments.flatMap(fragment => fragment.find('a[href]').toArray());
    let originalURL: string | undefined; let linkedTitle = '';
    for (const link of localLinks) {
      const node = $(link); const href = httpsURL(node.attr('href'), pageURL);
      if (!href) continue;
      const parsed = new URL(href);
      if (licenseName(href, node.text()) || /\.(?:jpe?g|png|gif|webp)(?:\?|$)/i.test(parsed.pathname)
        || parsed.pathname === '/' || parsed.hostname === new URL(pageURL).hostname
        || /twitter\.com|x\.com|facebook\.com|vk\.com|t\.me/.test(parsed.hostname)) continue;
      originalURL = href; linkedTitle = compact(node.text()); break;
    }
    const context = [...new Set([compact(heading.text()), alt, previousText, captionText, followingText].filter(Boolean))].join('\n').slice(0, 1800);
    if (!context || context.length < 12) return;
    const quotedTitle = (captionText || followingText).match(/[«“"]([^»”"]{3,150})[»”"]/u)?.[1];
    const title = (linkedTitle || alt || quotedTitle || compact(heading.text()) || previousText.slice(0, 140)).slice(0, 180);
    if (!title) return;
    let license = contextualLicense($, fragments);
    // A singular "This work is licensed" statement applies to the displayed work, not to every third-party item on an aggregator.
    if (!license) $('a[href*="creativecommons.org"]').each((_, node) => {
      if (license) return;
      const link = $(node);
      if (/this work is licensed under/i.test(compact(link.parent().text()))) license = licenseName(link.attr('href') || '', link.text());
    });
    const localCredit = [captionText, followingText, previousText].join(' ');
    const author = localCredit.match(/(?:Автор|Author)\s*:\s*([^,;\n.]{2,100})/iu)?.[1]?.trim()
      || $('meta[name="author"]').attr('content') || 'Не указан';
    seen.add(url);
    images.push({ id: `img${images.length + 1}`, url, title, context, sourceUrl: originalURL || pageURL, author: author.slice(0, 140), license: license || 'Не указана' });
  });
  const counts=new Map<string,number>();for(const image of images)counts.set(image.context,(counts.get(image.context)??0)+1);
  for(const image of images)if((counts.get(image.context)??0)>1||image.context.trim()===image.title.trim())image.needsVisualAnalysis=true;
  return images.slice(0, 16);
}
/** Resolve exact linked originals without keyword search; never substitute another meme or image. */
export async function preferOriginalImages(images: SourceImage[], fetcher: ArticleFetcher): Promise<SourceImage[]> {
  const originalPages = new Map<string, Promise<SourceImage[]>>();
  for (const image of images) {
    if (!/^https:\/\/turnoff\.us\/geek\/[a-z0-9-]+\/$/i.test(image.sourceUrl)) continue;
    if (!originalPages.has(image.sourceUrl)) originalPages.set(image.sourceUrl, (async () => {
      const response = await fetcher(image.sourceUrl, 1_000_000, 8_000);
      if (!/^text\/html/i.test(response.type)) return [];
      return extractArticleImages(Buffer.from(response.bytes).toString('utf8'), response.url);
    })().catch(() => []));
  }
  return Promise.all(images.map(async image => {
    const page = originalPages.get(image.sourceUrl); if (!page) return image;
    const candidates = await page;
    const original = candidates.find(candidate => {
      try {
        const asset = new URL(candidate.url); const expected = new URL(image.sourceUrl).pathname.split('/').filter(Boolean).at(-1);
        const file = asset.pathname.split('/').at(-1)?.replace(/\.(?:jpe?g|png|gif|webp)$/i, '');
        return asset.hostname === 'turnoff.us' && asset.pathname.startsWith('/image/') && file === expected;
      } catch { return false; }
    });
    return original ? { ...image, url: original.url, license: original.license !== 'Не указана' ? original.license : image.license,
      author: original.author !== 'Не указан' ? original.author : image.author } : image;
  }));
}
