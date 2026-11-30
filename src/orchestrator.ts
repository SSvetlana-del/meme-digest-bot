import { randomUUID } from 'node:crypto';
import type { Job, Stage } from './job.js';
import type { StorePort } from './store.js';
import type { QueuePort } from './queue.js';
import type { TelegramPort } from './telegram.js';
import { DeliveryUncertainError, TelegramError } from './telegram.js';
import type { Research, ImageAsset, ImageEditOptions,ResearchExclusions,ResearchProgress,PreparedResearch,SourceImage } from './types.js';
import { failureDetails,ServiceError } from './errors.js';
import {editKind} from './edit-intent.js';
import { imageCreditSummary } from './presentation.js';
import {hasImageEvidence,imagesBoundToFacts} from './image-binding.js';
import {createHash} from 'node:crypto';
import {assertNovelResearch} from './novelty.js';
import {cleanEditorialText} from './plain-text.js';
export interface AgentsPort {
 moderateTopic(topic:string):Promise<{allowed:boolean;reason?:string}>;
 research(topic:string,exclusions?:ResearchExclusions,progress?:ResearchProgress):Promise<Research>;
 prepareResearch?(topic:string,exclusions?:ResearchExclusions,progress?:ResearchProgress):Promise<PreparedResearch>;
 finishResearch?(prepared:PreparedResearch,exclusions?:ResearchExclusions,progress?:ResearchProgress):Promise<Research>;
 inspectSourceImage?(topic:string,image:SourceImage):Promise<SourceImage|null>;
 writePost(research:Research,revision?:string,previous?:string):Promise<string>;
 findImages(research:Research,edit?:ImageEditOptions):Promise<ImageAsset[]>;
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
   const kind=job.mode==='edit'?(job.editKind??editKind(job.revision??'')):undefined;
   const staged=Boolean(this.agents.prepareResearch&&this.agents.finishResearch&&this.agents.inspectSourceImage);
   if(staged&&job.stage==='research'&&!job.preparedResearch&&job.mode!=='edit')job.stage='prepare';
   // Old queued edit jobs are also routed without invoking research or the copywriter.
   if(kind==='images'&&['research','write'].includes(job.stage))job.stage='images';
   if(kind==='images')job.post=job.previousPost??job.post;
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
     job.stage=kind==='images'?'images':job.mode==='edit'&&hasImageEvidence(job.research)?'write':staged?'prepare':'research';
    }else if(job.stage==='prepare'){
     await this.status(job,job.mode==='again'?'Ищу другие мемы на ту же тему…':'Ресерчер ищет свежие упоминания мемов и проверяет источники…');
     job.preparedResearch=await this.agents.prepareResearch!(job.topic,job.exclusions,message=>this.status(job,message));
     job.inspectionIndex=0;job.stage='inspect';
    }else if(job.stage==='inspect'){
     if(!job.preparedResearch)throw new Error('Prepared sources checkpoint missing');
     const images=job.preparedResearch.sources.flatMap(s=>s.images??[]);
     const accepted=()=>new Set(images.filter(i=>!i.needsVisualAnalysis||i.visualReview==='accepted').map(i=>i.url)).size;
     const pending=images.filter(i=>i.needsVisualAnalysis&&!i.visualReview);
     const count=job.inspectionIndex??0;
     if((!job.inspectionFallback&&accepted()>=2)||!pending.length||count>=12){job.stage='research';}
     else{
      if(count===0)await this.status(job,process.env.GIGACHAT_VISION_MODEL?.trim()?'У картинок мало подписей на странице. Читаю сами изображения…':'У картинок мало подписей на странице. Распознаю надписи, чтобы объяснение совпадало с мемами…');
      else if(count%3===0)await this.status(job,`Проверено картинок: ${count}. Продолжаю искать подходящие по теме…`);
      const image=pending[0]!;
      try{
       const inspected=await this.agents.inspectSourceImage!(job.topic,image);
       if(inspected)Object.assign(image,inspected);else image.visualReview='rejected';
      }catch(error){
       // A malformed candidate is not evidence. Skip only this bounded format failure;
       // auth, billing, transport and provider safety refusals still fail explicitly.
       if(!(error instanceof ServiceError)||error.code!=='GIGA_INVALID_JSON_IMAGE_ANALYSIS')throw error;
       image.visualReview='unavailable';job.inspectionFormatFailures=(job.inspectionFormatFailures??0)+1;
       if(error.diagnostics)job.inspectionDiagnostics=error.diagnostics;
       if(job.inspectionFormatFailures===1)await this.status(job,'Не удалось разобрать ответ по одной картинке. Пропускаю её и проверяю остальные…');
      }
      job.inspectionIndex=count+1;
      job.stage=(!job.inspectionFallback&&accepted()>=2)||job.inspectionIndex>=12||pending.length===1?'research':'inspect';
     }
    }else if(job.stage==='research'){
     if(!job.preparedResearch)await this.status(job,job.mode==='again'?'Ищу другие мемы на ту же тему, исключая уже показанные…':'Ресерчер ищет свежие упоминания мемов и проверяет источники…');
     const requestTopic=job.mode==='edit'&&job.research?`${job.topic}. При наличии подтвержденных картинок приоритет этим мемам: ${job.research.memes.map(m=>m.name).join(', ')}`:job.topic;
     job.research=job.preparedResearch&&this.agents.finishResearch?await this.agents.finishResearch(job.preparedResearch,job.exclusions,message=>this.status(job,message)):await this.agents.research(requestTopic,job.mode==='again'?job.exclusions:undefined,message=>this.status(job,message));
     assertNovelResearch(job.research,job.exclusions);job.stage=next[job.stage]!;
    }else if(job.stage==='write'){
     if(!job.research)throw new Error('Research checkpoint missing');
     if(!hasImageEvidence(job.research)){job.stage='research';await this.store.save(job);await this.queue.enqueue(job);return;}
     await this.status(job,job.mode==='edit'?'Копирайтер вносит правки по проверенным фактам…':'Копирайтер готовит краткий обзор…');
     job.post=await this.agents.writePost(job.research,job.revision,job.previousPost);
     if(!job.post||job.post.length>1024)throw new Error('Caption exceeds Telegram limit');
     job.stage=job.mode==='edit'&&kind!=='both'&&imagesBoundToFacts(job.research,job.images)?'deliver':next[job.stage]!;
    }else if(job.stage==='images'){
     if(!job.research)throw new Error('Research checkpoint missing');
     await this.status(job,'Подбираю картинки именно разбираемых мемов…');
     if(kind==='images'&&!job.post)throw new ServiceError('EDIT_POST_MISSING','Текст сохранённого поста недоступен. Отправьте новую тему через /new.');
     job.images=kind==='images'||kind==='both'?await this.agents.findImages(job.research,{previousImages:job.images??[]}):await this.agents.findImages(job.research);
     if(job.images.length!==2||job.images[0]?.url===job.images[1]?.url)throw new Error('Two distinct images required');
     job.stage=next[job.stage]!;
    }else if(job.stage==='deliver'){
     if(!job.images||job.images.length!==2||!job.post||!job.research)throw new Error('Delivery checkpoint incomplete');
     assertNovelResearch(job.research,job.exclusions);
     if(job.mode==='again'&&job.images.some(image=>job.exclusions?.imageUrls.includes(image.url)))throw new ServiceError('RESEARCH_NO_NEW_MEMES','Получились уже показанные картинки. Дополнительная подборка сохранена.');
     if(!imagesBoundToFacts(job.research,job.images)){
      if(kind==='images')throw new ServiceError('EDIT_IMAGE_EVIDENCE_MISSING','Не удалось подтвердить соответствие новых картинок прежним фактам. Пост оставлен без изменений.');
      job.stage='research';delete job.images;delete job.post;await this.store.save(job);await this.queue.enqueue(job);return;
     }
     job.post=cleanEditorialText(job.post);
     if(!job.post||job.post.length>1024)throw new Error('Invalid plain text caption');
     const files=await Promise.all(job.images.map(image=>this.agents.downloadImage(image)));
     if(createHash('sha256').update(files[0]!.bytes).digest('hex')===createHash('sha256').update(files[1]!.bytes).digest('hex'))throw new Error('Duplicate image contents');
     job.stage='sending';await this.store.save(job);
     job.messageIds=await this.telegram.album(job.chatId,job.post,files);
     // Persist Telegram receipt before committing usage. Retried workers can settle the receipt without resending.
     await this.store.save(job);
     await this.store.complete(job);
     try{await this.telegram.text(job.chatId,imageCreditSummary(job),job.id);}catch{}
     return;
    }
    await this.store.save(job);
   }catch(error){
    // Captions are only candidates. If they proved insufficient, read the remaining
    // uncaptioned images once before giving up; never bypass provider moderation.
    if(job.stage==='research'&&error instanceof ServiceError&&['RESEARCH_INSUFFICIENT_EVIDENCE','RESEARCH_NO_NEW_MEMES'].includes(error.code)&&staged&&!job.inspectionFallback&&(job.inspectionIndex??0)<12&&job.preparedResearch?.sources.some(s=>s.images?.some(i=>i.needsVisualAnalysis&&!i.visualReview))){
     job.inspectionFallback=true;job.stage='inspect';
     await this.status(job,'Подписей оказалось недостаточно для этой темы. Проверяю надписи на остальных картинках из найденных публикаций…');
     await this.store.save(job);await this.queue.enqueue(job);return;
    }
    const failure=failureDetails(error,job.stage);
    job.error=failure.code;
    job.failedStage=job.stage;
    if(error instanceof ServiceError&&error.diagnostics)job.errorDiagnostics=error.diagnostics;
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
