import { randomUUID } from 'node:crypto';
import type { Job, Stage } from './job.js';
import type { StorePort } from './store.js';
import type { QueuePort } from './queue.js';
import type { TelegramPort } from './telegram.js';
import { DeliveryUncertainError, TelegramError } from './telegram.js';
import type { Research, ImageAsset } from './types.js';
import { failureDetails } from './errors.js';
export interface AgentsPort {
 moderateTopic(topic:string):Promise<{allowed:boolean;reason?:string}>;
 research(topic:string):Promise<Research>;
 writePost(research:Research,revision?:string,previous?:string):Promise<string>;
 findImages(research:Research):Promise<ImageAsset[]>;
 downloadImage(image:ImageAsset):Promise<{bytes:Uint8Array;contentType:string}>;
}
const next:Partial<Record<Stage,Stage>>={moderate:'research',research:'write',write:'images',images:'deliver'};
export class Orchestrator {
 constructor(private store:StorePort,private queue:QueuePort,private telegram:TelegramPort,private agents:AgentsPort){}
 private async status(job:Job,text:string){try{await this.telegram.text(job.chatId,text);}catch{/* Status delivery must not duplicate or lose the job. */}}
 async step(id:string){
  const token=randomUUID();
  if(!await this.store.lock(id,token))throw new Error('Job currently processing');
  try {
   const job=await this.store.get(id);if(!job||['done','failed','uncertain'].includes(job.stage))return;
   if(job.stage==='sending'&&job.messageIds?.length===2){await this.store.complete(job);return;}
   if(job.stage==='sending'){
    // Telegram has no idempotency key for sendMediaGroup. Never replay an ambiguous send.
    await this.store.fail(job,true);
    await this.status(job,'Не удалось подтвердить доставку. Проверьте чат: альбом мог прийти. Автоматически повторять отправку не буду, чтобы не создать дубликат.');return;
   }
   try {
    if(job.stage==='moderate'){
     await this.status(job,'Проверяю тему…');
     const decision=await this.agents.moderateTopic(job.mode==='edit'?`${job.topic}\nПравка: ${job.revision}`:job.topic);
     if(!decision.allowed){await this.store.fail(job);await this.status(job,'Не могу подготовить пост на эту тему. Темы 18+, наркотики и другой запрещенный контент не поддерживаются. Бесплатная попытка сохранена.');return;}
     job.stage=job.mode==='edit'?'write':'research';
    }else if(job.stage==='research'){
     await this.status(job,'Ресерчер ищет свежие упоминания мемов и проверяет источники…');
     job.research=await this.agents.research(job.topic);job.stage=next[job.stage]!;
    }else if(job.stage==='write'){
     if(!job.research)throw new Error('Research checkpoint missing');
     await this.status(job,job.mode==='edit'?'Копирайтер вносит правки по проверенным фактам…':'Копирайтер готовит краткий обзор…');
     job.post=await this.agents.writePost(job.research,job.revision,job.previousPost);
     if(!job.post||job.post.length>1024)throw new Error('Caption exceeds Telegram limit');
     job.stage=job.mode==='edit'?'deliver':next[job.stage]!;
    }else if(job.stage==='images'){
     if(!job.research)throw new Error('Research checkpoint missing');
     await this.status(job,'Художник подбирает две готовые картинки и проверяет лицензии…');
     job.images=await this.agents.findImages(job.research);
     if(job.images.length!==2||job.images[0]?.url===job.images[1]?.url)throw new Error('Two distinct images required');
     job.stage=next[job.stage]!;
    }else if(job.stage==='deliver'){
     if(!job.images||job.images.length!==2||!job.post||!job.research)throw new Error('Delivery checkpoint incomplete');
     const files=await Promise.all(job.images.map(image=>this.agents.downloadImage(image)));
     const attribution=imageAttribution(job);
     job.stage='sending';await this.store.save(job);
     job.messageIds=await this.telegram.album(job.chatId,job.post,files,attribution);
     // Persist Telegram receipt before committing usage. Retried workers can settle the receipt without resending.
     await this.store.save(job);
     await this.store.complete(job);
     for(const text of credits(job))await this.status(job,text);
     try{await this.telegram.text(job.chatId,'Готово. Можно изменить текст или задать новую тему.',true);}catch{}
     return;
    }
    await this.store.save(job);
   }catch(error){
    const failure=failureDetails(error,job.stage);
    job.error=failure.code;
    console.error('Job stage failed',{stage:job.stage,code:failure.code});
    if(job.stage==='sending'){
     if(job.messageIds?.length===2)throw error; // Redis outage: queue retries settlement using receipt.
     await this.store.fail(job,!(error instanceof TelegramError));
     await this.status(job,error instanceof DeliveryUncertainError?'Telegram не подтвердил доставку. Проверьте чат: картинки могли прийти. Повторную отправку автоматически не делаю.':'Не удалось отправить альбом. Попробуйте позже.');
    }else{
     await this.store.fail(job);
     await this.status(job,`${failure.hint}\nКод: ${failure.code}. Бесплатная попытка сохранена.`);
    }
    return;
   }
   // Queue failures are retryable. The saved checkpoint survives the function shutdown.
   await this.queue.enqueue(job);
  }finally{await this.store.unlock(id,token);}
 }
}
export function imageAttribution(job:Job):string {
 const text='Изображения (тематические иллюстрации, не оригиналы мемов):\n'+(job.images??[]).map((a,i)=>`${i+1}. ${a.title.slice(0,50)} — ${a.author.slice(0,70)}; ${a.license}\n${a.sourceUrl}`).join('\n');
 if(text.length>1024)throw new Error('Image attribution exceeds caption limit');
 return text;
}
export function credits(job:Job):string[] {
 if(!job.research||!job.images)return [];
 const heading=`Источники обзора (проверено ${job.research.checkedAt.slice(0,10)}):\n`;
 const messages:string[]=[];let current=heading;
 for(const [i,s] of job.research.sources.entries()){
  const entry=`${i+1}. ${s.title.slice(0,180)}\n${s.url}\n`;
  if(entry.length>3900)continue;
  if((current+entry).length>3900){messages.push(current);current='Источники (продолжение):\n';}
  current+=entry;
 }
 if(current!==heading)messages.push(current);
 return messages;
}
