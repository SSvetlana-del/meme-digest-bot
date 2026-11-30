import {fetchPublic} from '../src/sources.js';
import {readImageText} from '../src/ocr.js';
for(const name of ['01-job-meme-battle.jpg','02-job-meme-battle.jpg']){
 const file=await fetchPublic('https://opis-cdn.tinkoffjournal.ru/mercury/'+name,8000000,12000);
 const result=await readImageText(file.bytes);
 if(!result)throw new Error('OCR did not read '+name);
 console.log(JSON.stringify({file:name,confidence:result.confidence,text:result.text.slice(0,240)}));
}
