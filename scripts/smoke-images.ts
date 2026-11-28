import {enrichArticle} from '../src/articles.js';
import {fetchPublic,downloadImage,RECENCY_DAYS} from '../src/sources.js';
import {selectBoundImages,imagesBoundToFacts} from '../src/image-binding.js';
import type {Research,MemeFact} from '../src/types.js';
import {createHash} from 'node:crypto';
import {preferOriginalImages} from '../src/article-images.js';
import {gigaJSON} from '../src/gigachat.js';
import {z} from 'zod';
async function main(){
 const source=await enrichArticle({title:'Мемы про языки программирования',url:'https://www.iguides.ru/blogs/itmems/memy-pro-yazyki-programmirovaniya-8-komiksov-turnoffus/'},fetchPublic,new Date(),RECENCY_DAYS);
 source.id='s1';source.images=source.images?.map(image=>({...image,id:`s1-${image.id}`}));
 const names=['PHP vs Banana','Python Private Methods'];
 const memes=names.map(name=>{
  const image=source.images?.find(image=>image.title.toLowerCase()===name.toLowerCase());
  if(!image)throw new Error('Exact comic image missing');
  return {name,summary:image.context,origin:'Не проверяется этим smoke-тестом',usage:'Не проверяется этим smoke-тестом',imageKeywords:[],sourceIds:['s1'],imageIds:[image.id]} satisfies MemeFact;
 }) as unknown as Research['memes'];
 const facts:Research={topic:'мемы про айтишников',checkedAt:new Date().toISOString(),sources:[source],memes};
 const selected=selectBoundImages(facts);
 const refs=selected.map(asset=>source.images!.find(image=>image.id===asset.sourceImageId)!);
 const originals=await preferOriginalImages(refs,fetchPublic);originals.forEach((image,i)=>Object.assign(refs[i]!,image));
 const images=selectBoundImages(facts);if(!imagesBoundToFacts(facts,images))throw new Error('Image binding check failed');
 const hashes=[];
 for(const image of images){const data=await downloadImage(image);hashes.push(createHash('sha256').update(data.bytes).digest('hex'));console.log(image.memeName,'=>',image.url,data.contentType,data.bytes.length,'bytes',image.license);}
 if(hashes[0]===hashes[1])throw new Error('Duplicate image contents');
 console.log('Exact image binding and two distinct downloads verified. No Telegram post was sent.');
 if(process.argv.includes('--gigachat')){const result=await gigaJSON('Верни JSON {\"ok\":true}.',{test:true},z.object({ok:z.literal(true)}));console.log('GigaChat credential/TLS check:',result.ok);}
}
main().catch(error=>{console.error('Image smoke failed:',error instanceof Error?error.message:'unknown');process.exitCode=1;});
