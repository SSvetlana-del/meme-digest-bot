import type {Research,ImageAsset,SourceImage,MemeFact} from './types.js';
import {ServiceError} from './errors.js';
export function imageMatchesMeme(image:SourceImage,meme:MemeFact):boolean{
 const words=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
 const name=words(meme.name);return name.length>=3&&(' '+words(image.title+' '+image.context)+' ').includes(' '+name+' ');
}
export function imageEvidence(facts:Research,meme:MemeFact):SourceImage[]{
 const allowedSources=facts.sources.filter(s=>meme.sourceIds.includes(s.id));
 return allowedSources.flatMap(s=>s.images??[]).filter(i=>meme.imageIds?.includes(i.id)&&imageMatchesMeme(i,meme));
}
export function hasImageEvidence(facts?:Research):boolean{
 if(!facts||!facts.memes.length)return false;
 const ids=new Set<string>();
 for(const meme of facts.memes){const images=imageEvidence(facts,meme);if(!images.length)return false;for(const image of images)ids.add(image.id);}
 return ids.size>=2;
}
export function imagesBoundToFacts(facts:Research|undefined,assets:ImageAsset[]|undefined):boolean{
 if(!facts||assets?.length!==2||assets[0]?.url===assets[1]?.url||!hasImageEvidence(facts))return false;
 return assets.every((asset,index)=>{
  const meme=facts.memes[index % facts.memes.length]!;
  return asset.contextual===false&&asset.memeName===meme.name&&imageEvidence(facts,meme).some(image=>image.id===asset.sourceImageId&&image.url===asset.url&&image.sourceUrl===asset.sourceUrl);
 });
}

/** Legacy drafts may have saved image contexts without explicit imageIds. No new facts are inferred. */
export function restoreSavedImageEvidence(facts:Research):void{
 for(const meme of facts.memes){
  meme.imageIds=facts.sources.filter(s=>meme.sourceIds.includes(s.id)).flatMap(s=>s.images??[]).filter(image=>imageMatchesMeme(image,meme)).map(image=>image.id);
 }
}
export function selectBoundImages(facts:Research,avoidURLs:ReadonlySet<string>=new Set()):ImageAsset[]{
 if(!hasImageEvidence(facts))throw new ServiceError('IMAGE_MATCH_NOT_FOUND','Не удалось подтвердить совпадение картинок с описанием мема.');
 const used=new Set<string>();const selected:ImageAsset[]=[];
 for(let index=0;index<2;index++){
  const meme=facts.memes[index%facts.memes.length]!;
  const candidates=imageEvidence(facts,meme).filter(image=>!used.has(image.url));
  const image=candidates.find(image=>!avoidURLs.has(image.url))??candidates[0];
  if(!image)throw new ServiceError('IMAGE_MATCH_NOT_FOUND','Не нашлись две разные картинки именно разбираемых мемов.');
  selected.push({url:image.url,sourceUrl:image.sourceUrl,title:image.title,author:image.author,license:image.license,contextual:false,sourceImageId:image.id,memeName:meme.name});used.add(image.url);
 }
 return selected;
}
