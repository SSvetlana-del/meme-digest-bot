import {createRequire} from 'node:module';
import {mkdir,copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createWorker,OEM,PSM,type Worker} from 'tesseract.js';
import {ServiceError} from './errors.js';
const require=createRequire(import.meta.url);
let languages:Promise<string>|undefined;
function languageData(){
 return languages??=(async()=>{
  const directory=join(tmpdir(),'meme-bot-ocr-v1');await mkdir(directory,{recursive:true});
  await Promise.all([
   copyFile(require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'),join(directory,'eng.traineddata.gz')),
   copyFile(require.resolve('@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz'),join(directory,'rus.traineddata.gz')),
  ]);return directory;
 })();
}
/** Offline OCR of ready images. Language data and WASM ship with the function. */
export async function readImageText(bytes:Uint8Array):Promise<{text:string;confidence:number}|null>{
 if(!bytes.length||bytes.length>8000000)return null;
 let worker:Worker|undefined;let starting:Promise<Worker>|undefined;
 let phase:'assets'|'init'|'recognize'='assets';
 let timer:ReturnType<typeof setTimeout>|undefined;
 const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('OCR timeout')),30000);});
 try{
  const langPath=await Promise.race([languageData(),timeout]);
  phase='init';
  starting=createWorker('eng+rus',OEM.LSTM_ONLY,{workerPath:require.resolve('tesseract.js/src/worker-script/node/index.js'),langPath,gzip:true,cacheMethod:'none',logger:()=>{},errorHandler:()=>{}});
  worker=await Promise.race([starting,timeout]);
  phase='recognize';
  await worker.setParameters({tessedit_pageseg_mode:PSM.SPARSE_TEXT,user_defined_dpi:'150'});
  const result=await Promise.race([worker.recognize(Buffer.from(bytes),{},{text:true,blocks:true}),timeout]);
  const lines=(result.data.blocks??[]).flatMap(block=>block.paragraphs.flatMap(paragraph=>paragraph.lines)).filter(line=>{
   const words=line.text.match(/[\p{L}]{2,}/gu)??[];
   return line.confidence>=45&&(words.length>=2||words.some(word=>word.length>=6&&line.confidence>=75)||line.confidence>=60&&/^(?:не|ни|нет|not|no)$/iu.test(line.text.trim()));
  });
  const confidence=lines.length?lines.reduce((sum,line)=>sum+line.confidence,0)/lines.length:result.data.confidence;
  const text=(lines.length?lines.map(line=>line.text).join('\n'):result.data.text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim().slice(0,1600);
  if(text.replace(/\s/g,'').length<12||confidence<40)return null;
  return {text,confidence};
 }catch{
  if(phase==='assets')throw new ServiceError('OCR_ASSETS_MISSING','Не удалось загрузить данные распознавания текста. Нужна проверка сборки бота.');
  if(phase==='init')throw new ServiceError('OCR_ENGINE_FAILED','Не удалось запустить распознавание текста на сервере.');
  return null;
 }
 finally{
  if(timer)clearTimeout(timer);
  if(worker)await worker.terminate().catch(()=>{});
  else if(starting)void starting.then(w=>w.terminate()).catch(()=>{});
 }
}
