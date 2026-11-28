import { searchNews,searchWikimedia,downloadImage } from '../src/sources.js';
import { gigaJSON } from '../src/gigachat.js';
import { z } from 'zod';
async function main(){
 const sources=await searchNews(['мемы коты']);
 console.log('Recent source results:',sources.length);
 if(!sources.length)throw new Error('Search returned no recent evidence');
 const images=await searchWikimedia('Pepe the Frog');
 console.log('Licensed Wikimedia matches:',images.length);
 if(!images.length)throw new Error('No downloadable licensed image');
 const file=await downloadImage(images[0]!);console.log('Downloaded image:',file.contentType,file.bytes.length,'bytes');
 if(process.argv.includes('--gigachat')){
  const check=await gigaJSON('Верни JSON {"ok":true}.',{test:true},z.object({ok:z.literal(true)}));
  console.log('GigaChat credential/TLS check:',check.ok);
 }
}
main().catch((e:unknown)=>{console.error('Smoke check failed:',e instanceof Error?e.name:'UnknownError');process.exitCode=1;});
