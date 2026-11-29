import {extractArticleImages} from './article-images.js';
import type {ArticleFetcher} from './articles.js';
import {imageMatchesMeme} from './image-binding.js';
import type {Research} from './types.js';
/** Re-read only already cited pages for images; preserve the original factual research. */
export async function refreshSavedImageCandidates(facts:Research,fetcher:ArticleFetcher):Promise<void>{
 const cited=new Set(facts.memes.flatMap(meme=>meme.sourceIds));
 const sources=facts.sources.filter(source=>cited.has(source.id)).slice(0,3);
 await Promise.all(sources.map(async source=>{
  try{
   const page=await fetcher(source.url,1_500_000,8_000);
   if(!/text\/html|application\/xhtml\+xml/i.test(page.type))return;
   const candidates=extractArticleImages(Buffer.from(page.bytes).toString('utf8'),page.url)
    .filter(image=>facts.memes.some(meme=>meme.sourceIds.includes(source.id)&&imageMatchesMeme(image,meme)));
   const images=[...(source.images??[])];const urls=new Set(images.map(image=>image.url));const ids=new Set(images.map(image=>image.id));
   for(const candidate of candidates){
    if(images.length>=16)break;
    if(urls.has(candidate.url))continue;
    let n=1;while(ids.has(`${source.id}-edit-img${n}`))n++;
    const id=`${source.id}-edit-img${n}`;
    images.push({...candidate,id});urls.add(candidate.url);ids.add(id);
   }
   if(images.length)source.images=images;
  }catch{/* A publisher outage must not erase existing evidence or restart research. */}
 }));
}
