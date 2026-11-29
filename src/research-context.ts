import type {Source} from './types.js';
/** Keep IDs/URLs intact, bound prose and candidate count instead of sending entire pages back on each attempt. */
export function researchContext(input:Source[]):Source[]{
 const result:Source[]=[];let remaining=16;
 for(const source of input){
  if(result.length>=3||remaining<=0)break;
  const images=(source.images??[]).filter(image=>image.url.length<=1200&&image.sourceUrl.length<=1200).slice(0,Math.min(8,remaining)).map(image=>({...image,title:image.title.slice(0,180),context:image.context.slice(0,image.visualReview==='accepted'?1400:650)}));
  if(!images.length)continue;
  result.push({...source,excerpt:source.excerpt.slice(0,4000),images});remaining-=images.length;
 }
 while(JSON.stringify(result).length>32000){
  const last=result.at(-1);if(!last)break;
  if(last.images&&last.images.length>2)last.images.pop();else if(result.length>1)result.pop();else{last.excerpt=last.excerpt.slice(0,Math.max(200,last.excerpt.length-500));if(last.excerpt.length<=200)break;}
 }
 return result;
}
