import type {Research,ImageAsset,SourceImage,MemeFact} from './types.js';
import {ServiceError} from './errors.js';
export function imageMatchesMeme(image:SourceImage,meme:MemeFact):boolean{
 const words=(text:string)=>text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
 const name=words(meme.name);return name.length>=2&&(name===words(image.title)||name.length>=3&&(' '+words(image.title+' '+image.context)+' ').includes(' '+name+' '));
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
 const firstMeme=facts.memes[0],secondMeme=facts.memes[1]??firstMeme;
 let pair:[SourceImage,SourceImage]|undefined,score=Infinity;
 for(const first of imageEvidence(facts,firstMeme))for(const second of imageEvidence(facts,secondMeme)){
  if(first.url===second.url)continue;
  const cost=3*(Number(avoidURLs.has(first.url))+Number(avoidURLs.has(second.url)))+Number(avoidURLs.has(first.url));
  if(cost<score){pair=[first,second];score=cost;}
 }
 if(!pair)throw new ServiceError('IMAGE_MATCH_NOT_FOUND','Не нашлись две разные картинки именно разбираемых мемов.');
 return pair.map((image,index)=>({url:image.url,sourceUrl:image.sourceUrl,title:image.title,author:image.author,license:image.license,contextual:false,sourceImageId:image.id,memeName:(index===0?firstMeme:secondMeme).name}));
}
export type ImageSelectionRule='image_source_mismatch'|'image_name_mismatch'|'image_pair_missing'|'duplicate_meme';
/** Validate binding inside the model's bounded repair loop, not only after it has ended. */
export function imageSelectionIssues(facts:Research):{path:(string|number)[];rule:ImageSelectionRule}[]{
 const issues:{path:(string|number)[];rule:ImageSelectionRule}[]=[];
 if(!facts.memes.length)return issues; // An honest empty result remains allowed.
 const names=new Set<string>();
 facts.memes.forEach((meme,index)=>{
  const name=meme.name.normalize('NFKC').toLowerCase().trim();
  if(names.has(name))issues.push({path:['memes',index,'name'],rule:'duplicate_meme'});names.add(name);
  const images=facts.sources.filter(s=>meme.sourceIds.includes(s.id)).flatMap(s=>s.images??[]);
  for(const [n,id] of (meme.imageIds??[]).entries()){
   const image=images.find(i=>i.id===id);
   if(!image)issues.push({path:['memes',index,'imageIds',n],rule:'image_source_mismatch'});
   else if(!imageMatchesMeme(image,meme))issues.push({path:['memes',index,'name'],rule:'image_name_mismatch'});
  }
 });
 if(!issues.length){try{selectBoundImages(facts);}catch{issues.push({path:['memes'],rule:'image_pair_missing'});}}
 return issues;
}
