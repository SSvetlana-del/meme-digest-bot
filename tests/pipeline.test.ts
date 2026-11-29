import { describe,it,expect,vi } from 'vitest';
import { Bot,LIMIT_MESSAGE } from '../src/bot.js';
import { Orchestrator,type AgentsPort } from '../src/orchestrator.js';
import { DeliveryUncertainError } from '../src/telegram.js';
import {ServiceError} from '../src/errors.js';
import type { Job } from '../src/job.js';
import type { StorePort } from '../src/store.js';
import type { Research,ImageAsset } from '../src/types.js';
const research:Research={topic:'работа',checkedAt:'2026-11-28T12:00:00Z',memes:[{name:'Первый мем',summary:'Суть первого мема',origin:'Не подтверждено',usage:'Реакция на работу',imageKeywords:['one'],sourceIds:['s1']},{name:'Второй мем',summary:'Суть второго мема',origin:'Не подтверждено',usage:'Реакция на отдых',imageKeywords:['two'],sourceIds:['s2']}],sources:[{id:'s1',title:'Первый источник',url:'https://example.org/one',excerpt:'Суть',publishedAt:'2026-11-27T00:00:00Z',accessedAt:'2026-11-28T00:00:00Z'},{id:'s2',title:'Второй источник',url:'https://example.org/two',excerpt:'Суть',publishedAt:'2026-11-27T00:00:00Z',accessedAt:'2026-11-28T00:00:00Z'}]};
const images:ImageAsset[]=['one','two'].map(title=>({title,url:`https://upload.wikimedia.org/${title}.png`,sourceUrl:`https://commons.wikimedia.org/wiki/${title}`,author:'Author',license:'CC BY-SA 4.0',contextual:true}));
for(const [i,meme] of research.memes.entries()){
 const asset=images[i]!;asset.contextual=false;asset.sourceImageId=`s${i+1}-img1`;asset.memeName=meme.name;meme.imageIds=[asset.sourceImageId];
 research.sources[i]!.images=[{id:asset.sourceImageId,url:asset.url,title:asset.title,context:meme.name+': '+meme.summary,sourceUrl:asset.sourceUrl,author:asset.author,license:asset.license}];
}
class MemoryStore implements StorePort {
 jobs=new Map<string,Job>();counts=new Map<number,number>();active=new Map<number,string>();lastIds=new Map<number,string>();edits=new Set<number>();locks=new Set<string>();
 async begin(j:Job){if(this.jobs.has(j.id))return 'duplicate' as const;if(this.active.has(j.userId))return 'busy' as const;if(j.mode==='new'&&(this.counts.get(j.userId)??0)>=2)return 'limit' as const;this.jobs.set(j.id,structuredClone(j));this.active.set(j.userId,j.id);return 'started' as const;}
 async get(id:string){return structuredClone(this.jobs.get(id)??null);}
 async save(j:Job){this.jobs.set(j.id,structuredClone(j));}
 async lock(id:string,_token:string){if(this.locks.has(id))return false;this.locks.add(id);return true;}
 async unlock(id:string,_token:string){this.locks.delete(id);}
 async complete(j:Job){if(this.jobs.get(j.id)?.stage==='done')return;await this.save({...j,stage:'done'});if(j.mode==='new')this.counts.set(j.userId,await this.used(j.userId)+1);this.lastIds.set(j.userId,j.id);this.active.delete(j.userId);}
 async fail(j:Job,uncertain=false){await this.save({...j,stage:uncertain?'uncertain':'failed'});if(!uncertain)this.active.delete(j.userId);}
 async last(user:number){const id=this.lastIds.get(user);return id?this.get(id):null;}
 async used(user:number){return this.counts.get(user)??0;}
 async editing(user:number,value?:boolean){if(value!==undefined){if(value)this.edits.add(user);else this.edits.delete(user);}return this.edits.has(user);}
}
function fixture(){
 const store=new MemoryStore();const queue={enqueue:vi.fn(async(_j:Job)=>{})};
 const telegram={text:vi.fn(async()=>{}),album:vi.fn(async(_chatId:number,_post:string,_files:{bytes:Uint8Array;contentType:string}[])=>[101,102])};
 const agents:AgentsPort={moderateTopic:vi.fn(async()=>({allowed:true})),research:vi.fn(async()=>research),writePost:vi.fn(async()=> 'О чем говорят два мема? Первый мем и Второй мем — обзор. А какой видели вы? #мемы #обзор #сеть'),findImages:vi.fn(async()=>images),downloadImage:vi.fn(async(image:ImageAsset)=>({bytes:new Uint8Array([image.url.includes('one')?1:2]),contentType:'image/png'}))};
 const bot=new Bot(store,queue,telegram),worker=new Orchestrator(store,queue,telegram,agents);
 const update=(id:number,text='работа')=>({update_id:id,message:{from:{id:42},chat:{id:42,type:'private'},text}});
 async function finish(id:string){for(let i=0;i<6;i++)await worker.step(id);}
 return {store,queue,telegram,agents,bot,worker,update,finish};
}
describe('Durable orchestration and free quota',()=>{
 it('sends exactly two images and charges once even when QStash replays',async()=>{
  const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');await f.worker.step('tg-1');
  expect(f.telegram.album).toHaveBeenCalledTimes(1);expect(f.telegram.album.mock.calls[0]?.length).toBe(3);
  expect(await f.store.used(42)).toBe(1);expect((await f.store.get('tg-1'))?.stage).toBe('done');
 });
 it('allows only two free posts then announces unavailable payment',async()=>{
  const f=fixture();for(const id of [1,2]){await f.bot.handle(f.update(id));await f.finish(`tg-${id}`);}
  await f.bot.handle(f.update(3));expect(f.telegram.album).toHaveBeenCalledTimes(2);
  expect(f.telegram.text).toHaveBeenLastCalledWith(42,LIMIT_MESSAGE);expect(await f.store.get('tg-3')).toBeNull();
 });
 it('resumes enqueue after a transient queue failure without starting another job',async()=>{
  const f=fixture();f.queue.enqueue.mockRejectedValueOnce(new Error('network'));
  await expect(f.bot.handle(f.update(1))).rejects.toThrow();await f.bot.handle(f.update(1));await f.finish('tg-1');
  expect(f.telegram.album).toHaveBeenCalledTimes(1);expect(await f.store.used(42)).toBe(1);
 });
 it('serializes two simultaneous topics from one user',async()=>{
  const f=fixture();await Promise.all([f.bot.handle(f.update(1)),f.bot.handle(f.update(2))]);
  expect(f.store.jobs.size).toBe(1);expect(f.queue.enqueue).toHaveBeenCalledTimes(1);
 });
 it('rejects moderated topic without research or consuming quota',async()=>{
  const f=fixture();vi.mocked(f.agents.moderateTopic).mockResolvedValue({allowed:false});await f.bot.handle(f.update(1,'adult'));await f.finish('tg-1');
  expect(f.agents.research).not.toHaveBeenCalled();expect(f.telegram.album).not.toHaveBeenCalled();expect(await f.store.used(42)).toBe(0);expect(f.store.active.size).toBe(0);
 });
 it('preserves free post on unavailable research or missing images',async()=>{
  const f=fixture();vi.mocked(f.agents.research).mockRejectedValueOnce(new Error('No evidence'));await f.bot.handle(f.update(1));await f.finish('tg-1');
  expect(await f.store.used(42)).toBe(0);await f.bot.handle(f.update(2));vi.mocked(f.agents.findImages).mockResolvedValueOnce([images[0]!]);await f.finish('tg-2');
  expect(await f.store.used(42)).toBe(0);expect(f.telegram.album).not.toHaveBeenCalled();
 });
 it('edits a completed post for free with original research and images',async()=>{
  const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');await f.bot.handle(f.update(2,'/edit короче'));await f.finish('tg-2');
  expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.findImages).toHaveBeenCalledTimes(1);
  expect(f.agents.writePost).toHaveBeenLastCalledWith(research,'короче',expect.any(String));expect(await f.store.used(42)).toBe(1);expect(f.telegram.album).toHaveBeenCalledTimes(2);
 });
 it('does not replay an ambiguous Telegram album',async()=>{
  const f=fixture();f.telegram.album.mockRejectedValueOnce(new DeliveryUncertainError());await f.bot.handle(f.update(1));await f.finish('tg-1');await f.worker.step('tg-1');
  expect(f.telegram.album).toHaveBeenCalledTimes(1);expect((await f.store.get('tg-1'))?.stage).toBe('uncertain');
 });
 it('settles a persisted Telegram receipt without resending',async()=>{
  const f=fixture();await f.bot.handle(f.update(1));const j=(await f.store.get('tg-1'))!;await f.store.save({...j,stage:'sending',messageIds:[1,2]});await f.worker.step(j.id);await f.worker.step(j.id);
  expect(f.telegram.album).not.toHaveBeenCalled();expect(await f.store.used(42)).toBe(1);
 });
 it('does not turn an expired edit draft into a newly charged topic',async()=>{
  const f=fixture();await f.bot.handle(f.update(1,'/edit убери хэштеги'));expect(f.store.jobs.size).toBe(0);expect(f.queue.enqueue).not.toHaveBeenCalled();
 });
});

it('keeps research URLs out of the default result and reveals them on a bound source button',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 expect(JSON.stringify(f.telegram.text.mock.calls)).not.toContain('https://example.org');
 expect(f.telegram.text).toHaveBeenLastCalledWith(42,expect.stringContaining('Изображения:'),'tg-1');
 await f.bot.handle({update_id:2,callback_query:{id:'callback',data:'sources:tg-1',from:{id:42},message:{chat:{id:42,type:'private'}}}});
 expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('https://example.org/one');
 expect(await f.store.used(42)).toBe(1);
});
it('does not reveal another users source records through a guessed job ID',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');f.telegram.text.mockClear();
 await f.bot.handle({update_id:2,callback_query:{id:'callback',data:'sources:tg-1',from:{id:43},message:{chat:{id:43,type:'private'}}}});
 expect(JSON.stringify(f.telegram.text.mock.calls)).not.toContain('https://example.org');
});

it('keeps text and facts on legacy image edits without repeating research or copywriting',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 const old=(await f.store.get('tg-1'))!;old.images=old.images!.map(x=>({...x,contextual:true}));old.research!.memes.forEach(m=>delete m.imageIds);await f.store.save(old);
 vi.mocked(f.agents.findImages).mockImplementationOnce(async facts=>{
  facts.memes.forEach((m,i)=>m.imageIds=[facts.sources[i]!.images![0]!.id]);
  return images;
 });
 await f.bot.handle(f.update(2,'/edit Исправь картинки'));await f.finish('tg-2');
 expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.writePost).toHaveBeenCalledTimes(1);expect(f.agents.findImages).toHaveBeenCalledTimes(2);expect(await f.store.used(42)).toBe(1);
 expect(f.telegram.album.mock.calls[1]![1]).toBe(old.post);
 expect((await f.store.get('tg-2'))?.research?.memes.map(m=>m.summary)).toEqual(old.research!.memes.map(m=>m.summary));
});
it.each(['/images','/edit Исправь картинки: они должны соответствовать описанным мемам'])('routes %s straight to image selection after moderation',async command=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 const original=(await f.store.last(42))!;
 await f.bot.handle(f.update(2,command));await f.worker.step('tg-2');
 expect((await f.store.get('tg-2'))?.stage).toBe('images');
 await f.finish('tg-2');
 expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.writePost).toHaveBeenCalledTimes(1);
 expect(f.agents.findImages).toHaveBeenLastCalledWith(original.research,{previousImages:original.images});
 expect(f.telegram.album.mock.calls[1]![1]).toBe(original.post);
 expect(await f.store.used(42)).toBe(1);
});
it('offers a working image-only button',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 await f.bot.handle({update_id:2,callback_query:{id:'images-callback',data:'images',from:{id:42},message:{chat:{id:42,type:'private'}}}});
 await f.finish('tg-2');expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.writePost).toHaveBeenCalledTimes(1);expect((await f.store.get('tg-2'))?.stage).toBe('done');
});
it('leaves the last post intact when saved images are insufficient instead of researching again',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');const original=await f.store.last(42);
 vi.mocked(f.agents.findImages).mockRejectedValueOnce(new ServiceError('EDIT_IMAGE_EVIDENCE_MISSING','Нет подтверждённых изображений в сохранённых источниках.'));
 await f.bot.handle(f.update(2,'/images'));await f.finish('tg-2');
 expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.writePost).toHaveBeenCalledTimes(1);expect(f.telegram.album).toHaveBeenCalledTimes(1);
 expect(await f.store.last(42)).toEqual(original);expect(await f.store.used(42)).toBe(1);expect(f.store.active.size).toBe(0);
});
it('does not bypass edit moderation for image commands',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');vi.mocked(f.agents.moderateTopic).mockResolvedValueOnce({allowed:false});
 await f.bot.handle(f.update(2,'/images adult'));await f.finish('tg-2');
 expect(f.agents.findImages).toHaveBeenCalledTimes(1);expect(f.telegram.album).toHaveBeenCalledTimes(1);
});
it('does not fall back to research if replacement images fail the final binding check',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 vi.mocked(f.agents.findImages).mockResolvedValueOnce(images.map(i=>({...i,contextual:true})));
 await f.bot.handle(f.update(2,'/images'));await f.finish('tg-2');
 expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.telegram.album).toHaveBeenCalledTimes(1);expect((await f.store.get('tg-2'))?.error).toBe('EDIT_IMAGE_EVIDENCE_MISSING');
});
it('routes old queued image edits away from research without rewriting their post',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 const original=(await f.store.last(42))!;
 await f.store.begin({...original,id:'tg-2',stage:'research',mode:'edit',revision:'Замени картинки',previousPost:original.post,editKind:undefined});
 await f.finish('tg-2');expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.writePost).toHaveBeenCalledTimes(1);expect((await f.store.get('tg-2'))?.post).toBe(original.post);
});
it('applies both text and image edits when explicitly requested',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 await f.bot.handle(f.update(2,'/edit замени картинки и сократи текст'));await f.finish('tg-2');
 expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.writePost).toHaveBeenCalledTimes(2);expect(f.agents.findImages).toHaveBeenCalledTimes(2);
});
