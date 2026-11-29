import type {Research,ResearchExclusions,Source,SourceImage} from './types.js';
import {normalizedTopic} from './topics.js';
import {imageEvidence} from './image-binding.js';
import {ServiceError} from './errors.js';
function urlKey(value:string):string{
 try{const url=new URL(value);url.hash='';for(const key of [...url.searchParams.keys()])if(/^(?:utm_.+|fbclid|width|height|w|h|fit|format|quality)$/i.test(key))url.searchParams.delete(key);url.searchParams.sort();return url.href;}catch{return value;}
}
export function exclusionsFrom(facts:Research,images:{url:string;sourceUrl:string}[]=[]):ResearchExclusions{
 const evidence=facts.memes.flatMap(meme=>imageEvidence(facts,meme));
 const publicationURLs=new Set(facts.sources.map(source=>urlKey(source.url)));
 return {memeNames:facts.memes.map(m=>m.name),imageUrls:[...new Set([...evidence,...images].map(i=>i.url))],imageSourceUrls:[...new Set([...evidence,...images].map(i=>i.sourceUrl).filter(url=>!publicationURLs.has(urlKey(url))))]};
}
function shownImage(image:SourceImage,exclude:ResearchExclusions):boolean{
 const context=' '+normalizedTopic(image.title+' '+image.context)+' ';
 return exclude.imageUrls.some(url=>urlKey(url)===urlKey(image.url))||exclude.imageSourceUrls.some(url=>urlKey(url)===urlKey(image.sourceUrl))
  ||exclude.memeNames.some(name=>context.includes(' '+normalizedTopic(name)+' '));
}
export function filterPreviouslyShown(sources:Source[],exclude?:ResearchExclusions):Source[]{
 if(!exclude)return sources;
 return sources.map(source=>({...source,images:(source.images??[]).filter(image=>!shownImage(image,exclude))}));
}
export function assertNovelResearch(facts:Research,exclude?:ResearchExclusions):void{
 if(!exclude)return;
 const names=new Set(exclude.memeNames.map(normalizedTopic));
 if(facts.memes.some(m=>names.has(normalizedTopic(m.name))||imageEvidence(facts,m).some(image=>shownImage(image,exclude))))
  throw new ServiceError('RESEARCH_NO_NEW_MEMES','Нашлись только уже показанные мемы. Дополнительная подборка сохранена.');
}
