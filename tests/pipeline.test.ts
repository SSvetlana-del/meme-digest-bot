import { describe,it,expect,vi } from 'vitest';
import { Bot,LIMIT_MESSAGE,REROLL_LIMIT_MESSAGE } from '../src/bot.js';
import { Orchestrator,type AgentsPort } from '../src/orchestrator.js';
import { DeliveryUncertainError } from '../src/telegram.js';
import {ServiceError} from '../src/errors.js';
import type { Job } from '../src/job.js';
import type { StorePort } from '../src/store.js';
import type { Research,ImageAsset,PreparedResearch,SourceImage } from '../src/types.js';
import {topicKey} from '../src/topics.js';
const research:Research={topic:'работа',checkedAt:'2026-11-28T12:00:00Z',memes:[{name:'Первый мем',summary:'Суть первого мема',origin:'Не подтверждено',usage:'Реакция на работу',imageKeywords:['one'],sourceIds:['s1']},{name:'Второй мем',summary:'Суть второго мема',origin:'Не подтверждено',usage:'Реакция на отдых',imageKeywords:['two'],sourceIds:['s2']}],sources:[{id:'s1',title:'Первый источник',url:'https://example.org/one',excerpt:'Суть',publishedAt:'2026-11-27T00:00:00Z',accessedAt:'2026-11-28T00:00:00Z'},{id:'s2',title:'Второй источник',url:'https://example.org/two',excerpt:'Суть',publishedAt:'2026-11-27T00:00:00Z',accessedAt:'2026-11-28T00:00:00Z'}]};
const images:ImageAsset[]=['one','two'].map(title=>({title,url:`https://upload.wikimedia.org/${title}.png`,sourceUrl:`https://commons.wikimedia.org/wiki/${title}`,author:'Author',license:'CC BY-SA 4.0',contextual:true}));
for(const [i,meme] of research.memes.entries()){
 const asset=images[i]!;asset.contextual=false;asset.sourceImageId=`s${i+1}-img1`;asset.memeName=meme.name;meme.imageIds=[asset.sourceImageId];
 research.sources[i]!.images=[{id:asset.sourceImageId,url:asset.url,title:asset.title,context:meme.name+': '+meme.summary,sourceUrl:asset.sourceUrl,author:asset.author,license:asset.license}];
}
class MemoryStore implements StorePort {
 jobs=new Map<string,Job>();counts=new Map<number,number>();rerolls=new Map<number,number>();topicIds=new Map<string,string>();active=new Map<number,string>();lastIds=new Map<number,string>();edits=new Set<number>();locks=new Set<string>();owner:number|null=null;attemptIds=new Map<number,string>();
 async begin(j:Job){const exempt=await this.quotaExempt(j.userId);if(this.jobs.has(j.id))return 'duplicate' as const;if(this.active.has(j.userId))return 'busy' as const;if(!exempt&&j.mode==='again'&&(this.rerolls.get(j.userId)??0)>=1)return 'reroll_limit' as const;if(!exempt&&j.mode==='new'&&this.topicIds.has(`${j.userId}:${topicKey(j.topic)}`))return 'same_topic' as const;if(!exempt&&j.mode==='new'&&(this.counts.get(j.userId)??0)>=2)return 'limit' as const;this.jobs.set(j.id,structuredClone(j));this.attemptIds.set(j.userId,j.id);this.active.set(j.userId,j.id);return 'started' as const;}
 async get(id:string){return structuredClone(this.jobs.get(id)??null);}
 async save(j:Job){this.jobs.set(j.id,structuredClone(j));}
 async lock(id:string,_token:string){if(this.locks.has(id))return false;this.locks.add(id);return true;}
 async unlock(id:string,_token:string){this.locks.delete(id);}
 async complete(j:Job){if(this.jobs.get(j.id)?.stage==='done')return;await this.save({...j,stage:'done'});if(j.mode==='new')this.counts.set(j.userId,await this.used(j.userId)+1);if(j.mode==='again')this.rerolls.set(j.userId,await this.rerollsUsed(j.userId)+1);if(j.mode==='new'||j.mode==='again')this.topicIds.set(`${j.userId}:${topicKey(j.topic)}`,j.id);this.lastIds.set(j.userId,j.id);this.active.delete(j.userId);}
 async fail(j:Job,uncertain=false){await this.save({...j,stage:uncertain?'uncertain':'failed'});if(!uncertain)this.active.delete(j.userId);}
 async last(user:number){const id=this.lastIds.get(user);return id?this.get(id):null;}
 async lastAttempt(user:number){const id=this.attemptIds.get(user);return id?this.get(id):null;}
 async used(user:number){return this.counts.get(user)??0;}
 async rerollsUsed(user:number){return this.rerolls.get(user)??0;}
 async topic(user:number,topic:string){const id=this.topicIds.get(`${user}:${topicKey(topic)}`);return id?this.get(id):null;}
 async quotaExempt(user:number,username?:string){if(this.owner===null&&username?.toLowerCase()==='sveta_akina')this.owner=user;return this.owner===user;}
 async editing(user:number,value?:boolean){if(value!==undefined){if(value)this.edits.add(user);else this.edits.delete(user);}return this.edits.has(user);}
}
function fixture(){
 const store=new MemoryStore();const queue={enqueue:vi.fn(async(_j:Job)=>{})};
 const telegram={text:vi.fn(async()=>{}),caption:vi.fn(async(_chatId:number,_messageId:number,_text:string,_resultId?:string)=>{}),album:vi.fn(async(_chatId:number,_post:string,_files:{bytes:Uint8Array;contentType:string}[])=>[101,102])};
 const agents:AgentsPort={moderateTopic:vi.fn(async()=>({allowed:true})),research:vi.fn(async()=>research),writePost:vi.fn(async(facts:Research)=>facts.memes.map(m=>m.name+' — '+m.summary).join('\n')+'\nКакой видели вы? #мемы #обзор #сеть'),findImages:vi.fn(async(facts:Research)=>facts.memes.map(m=>{const image=facts.sources.flatMap(s=>s.images??[]).find(i=>m.imageIds?.includes(i.id))!;return {url:image.url,sourceUrl:image.sourceUrl,title:image.title,author:image.author,license:image.license,contextual:false,sourceImageId:image.id,memeName:m.name};})),downloadImage:vi.fn(async(image:ImageAsset)=>({bytes:Buffer.from(image.url),contentType:'image/png'}))};
 const bot=new Bot(store,queue,telegram),worker=new Orchestrator(store,queue,telegram,agents);
 const update=(id:number,text='работа')=>({update_id:id,message:{from:{id:42},chat:{id:42,type:'private'},text}});
 async function finish(id:string){for(let i=0;i<25;i++)await worker.step(id);}
 return {store,queue,telegram,agents,bot,worker,update,finish};
}
describe('Durable orchestration and free quota',()=>{
 it('sends exactly two images and charges once even when QStash replays',async()=>{
  const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');await f.worker.step('tg-1');
  expect(f.telegram.album).toHaveBeenCalledTimes(1);expect(f.telegram.album.mock.calls[0]?.length).toBe(3);
  expect(await f.store.used(42)).toBe(1);expect((await f.store.get('tg-1'))?.stage).toBe('done');
 });
 it('allows only two free posts then announces unavailable payment',async()=>{
  const f=fixture();for(const id of [1,2]){await f.bot.handle(f.update(id,id===1?'работа':'котики'));await f.finish(`tg-${id}`);}
  await f.bot.handle(f.update(3,'ипотека'));expect(f.telegram.album).toHaveBeenCalledTimes(2);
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

function otherMemes():Research{
 const fresh=structuredClone(research);
 fresh.memes.forEach((m,i)=>{
  m.name=`Новый мем ${i+1}`;m.summary=`Новая сцена ${i+1}`;
  const image=fresh.sources[i]!.images![0]!;
  image.url=`https://cdn.example/new-${i}.png`;image.sourceUrl=`https://author.example/new-${i}`;image.title=m.name;image.context=m.name+' — другая сцена.';
 });
 return fresh;
}
function againCallback(id:number,jobId='tg-1',user=42){return {update_id:id,callback_query:{id:`cb-${id}`,data:`again:${jobId}`,from:{id:user},message:{chat:{id:user,type:'private'}}}};}
it('allows two distinct topics plus one reroll total, without double charging queue replays',async()=>{
 const f=fixture();for(const [id,topic] of [[1,'работа'],[2,'котики']] as const){await f.bot.handle(f.update(id,topic));await f.finish(`tg-${id}`);}
 vi.mocked(f.agents.research).mockResolvedValueOnce(otherMemes());
 await f.bot.handle(againCallback(3));await f.finish('tg-3');await f.worker.step('tg-3');
 expect(await f.store.used(42)).toBe(2);expect(await f.store.rerollsUsed(42)).toBe(1);expect(f.telegram.album).toHaveBeenCalledTimes(3);
 expect(f.agents.research).toHaveBeenLastCalledWith('работа',expect.objectContaining({memeNames:['Первый мем','Второй мем']}),expect.any(Function));
 await f.bot.handle(againCallback(4,'tg-2'));expect(f.telegram.text).toHaveBeenLastCalledWith(42,REROLL_LIMIT_MESSAGE);expect(await f.store.get('tg-4')).toBeNull();
 await f.bot.handle(f.update(5,'ипотека'));expect(await f.store.get('tg-5')).toBeNull();
});
it('preserves the second distinct topic when reroll is used after the first',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');vi.mocked(f.agents.research).mockResolvedValueOnce(otherMemes());
 await f.bot.handle(f.update(2,'/again'));await f.finish('tg-2');
 await f.bot.handle(f.update(3,'котики'));await f.finish('tg-3');
 expect(await f.store.used(42)).toBe(2);expect(await f.store.rerollsUsed(42)).toBe(1);expect(f.telegram.album).toHaveBeenCalledTimes(3);
});
it('treats the same topic with changed case and punctuation as a reroll',async()=>{
 const f=fixture();await f.bot.handle(f.update(1,'Мемы про работу'));await f.finish('tg-1');vi.mocked(f.agents.research).mockResolvedValueOnce(otherMemes());
 await f.bot.handle(f.update(2,'мемы ПРО работу!'));await f.finish('tg-2');
 expect((await f.store.get('tg-2'))?.mode).toBe('again');expect(await f.store.used(42)).toBe(1);expect(await f.store.rerollsUsed(42)).toBe(1);
});
it('preserves the reroll and original post when research only returns old memes',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');const original=await f.store.last(42);
 await f.bot.handle(f.update(2,'/again'));await f.finish('tg-2');
 expect((await f.store.get('tg-2'))?.error).toBe('RESEARCH_NO_NEW_MEMES');expect(f.telegram.album).toHaveBeenCalledTimes(1);
 expect(await f.store.rerollsUsed(42)).toBe(0);expect(await f.store.last(42)).toEqual(original);
 vi.mocked(f.agents.research).mockResolvedValueOnce(otherMemes());await f.bot.handle(f.update(3,'/again'));await f.finish('tg-3');expect(await f.store.rerollsUsed(42)).toBe(1);
});
it('preserves the reroll on provider failure and on rejected topics',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 vi.mocked(f.agents.research).mockRejectedValueOnce(new ServiceError('GIGA_OUTPUT_BLOCKED_RESEARCH_SOURCES','Гигачат отклонил разбор.'));
 await f.bot.handle(f.update(2,'/again'));await f.finish('tg-2');expect(await f.store.rerollsUsed(42)).toBe(0);
 vi.mocked(f.agents.moderateTopic).mockResolvedValueOnce({allowed:false});await f.bot.handle(f.update(3,'/again'));await f.finish('tg-3');expect(await f.store.rerollsUsed(42)).toBe(0);expect(f.telegram.album).toHaveBeenCalledTimes(1);
});
it.each(['/edit сократи текст','/images'])('does not allow old command %s to bypass the shared reroll limit',async command=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');vi.mocked(f.agents.research).mockResolvedValueOnce(otherMemes());
 await f.bot.handle(f.update(2,command));await f.finish('tg-2');expect((await f.store.get('tg-2'))?.mode).toBe('again');expect(await f.store.rerollsUsed(42)).toBe(1);
 await f.bot.handle(f.update(3,command));expect(f.telegram.text).toHaveBeenLastCalledWith(42,REROLL_LIMIT_MESSAGE);
});
it('rejects a reroll button from someone elses result and an expired source',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');
 await f.bot.handle(againCallback(2,'tg-1',43));expect(await f.store.get('tg-2')).toBeNull();
 f.store.jobs.delete('tg-1');await f.bot.handle(againCallback(3));expect(await f.store.get('tg-3')).toBeNull();expect(await f.store.rerollsUsed(42)).toBe(0);
});
it('serializes concurrent reroll requests and deduplicates repeated Telegram updates',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');vi.mocked(f.agents.research).mockResolvedValueOnce(otherMemes());
 await Promise.all([f.bot.handle(againCallback(2)),f.bot.handle(againCallback(3))]);
 expect([...f.store.jobs.values()].filter(j=>j.mode==='again')).toHaveLength(1);
 await f.bot.handle(againCallback(2));await f.finish('tg-2');await f.bot.handle(againCallback(2));
 expect(f.telegram.album).toHaveBeenCalledTimes(2);expect(await f.store.rerollsUsed(42)).toBe(1);
});
it('shows the separate counters and gives the bonus to existing users without resetting their topic count',async()=>{
 const f=fixture();f.store.counts.set(42,2);await f.bot.handle(f.update(1,'/status'));
 expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('Дополнительных подборок: 0 из 1');
 expect(await f.store.used(42)).toBe(2);
});
it('cleans persisted legacy Markdown immediately before delivering a queued image edit',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');const original=(await f.store.last(42))!;
 const oldPost='## Заголовок\n\\*\\*Объяснение\\*\\* мема.\n#мемы #обзор #сеть';
 await f.store.begin({...original,id:'tg-2',stage:'deliver',mode:'edit',editKind:'images',previousPost:oldPost,post:oldPost});await f.worker.step('tg-2');
 expect(f.telegram.album.mock.calls[1]![1]).toBe('Заголовок\nОбъяснение мема.\n#мемы #обзор #сеть');
 expect((await f.store.get('tg-2'))?.post).not.toContain('**');
});
it('cleans a previously delivered caption without spending a topic or reroll or researching again',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');const old=(await f.store.last(42))!;
 old.post='## Заголовок\n**Объяснение**\n#мемы #обзор #сеть';await f.store.save(old);
 await f.bot.handle(f.update(2,'/clean'));
 expect(f.telegram.caption).toHaveBeenCalledExactlyOnceWith(42,101,'Заголовок\nОбъяснение\n#мемы #обзор #сеть','tg-1');
 expect(f.agents.research).toHaveBeenCalledTimes(1);expect(f.agents.writePost).toHaveBeenCalledTimes(1);expect(f.telegram.album).toHaveBeenCalledTimes(1);
 expect(await f.store.used(42)).toBe(1);expect(await f.store.rerollsUsed(42)).toBe(0);
 await f.bot.handle(f.update(3,'/clean'));expect(f.telegram.caption).toHaveBeenCalledTimes(1);
});
it('does not change the saved post or spend quota if Telegram rejects caption cleanup',async()=>{
 const f=fixture();await f.bot.handle(f.update(1));await f.finish('tg-1');const old=(await f.store.last(42))!;old.post='## Заголовок';await f.store.save(old);
 f.telegram.caption.mockRejectedValueOnce(new Error('Telegram unavailable'));await f.bot.handle(f.update(2,'/clean'));
 expect((await f.store.last(42))?.post).toBe(old.post);expect(await f.store.rerollsUsed(42)).toBe(0);
});
it('forwards research progress and preserves topic allowance when GigaChat timeouts are exhausted',async()=>{
 const f=fixture();
 vi.mocked(f.agents.research).mockImplementationOnce(async(_topic,_exclude,progress)=>{
  await progress?.('Публикации найдены. Разбираю мемы…');await progress?.('Гигачат задерживается. Повторяю разбор один раз…');
  throw new ServiceError('GIGA_COMPLETION_TIMEOUT_RESEARCH_SOURCES','Не удалось дождаться разбора публикаций от Гигачата.');
 });
 await f.bot.handle(f.update(1,'мемы про поиск работы в 2026 году'));await f.finish('tg-1');
 expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('Публикации найдены');
 expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('Повторяю разбор один раз');
 expect(await f.store.used(42)).toBe(0);expect(await f.store.rerollsUsed(42)).toBe(0);expect(f.telegram.album).not.toHaveBeenCalled();
 expect((await f.store.get('tg-1'))?.error).toBe('GIGA_COMPLETION_TIMEOUT_RESEARCH_SOURCES');
});
it('recognizes the actual Telegram username and shows unlimited status despite used quotas',async()=>{
 const f=fixture();f.store.counts.set(42,20);f.store.rerolls.set(42,20);
 const status=f.update(1,'/status');await f.bot.handle({...status,message:{...status.message,from:{id:42,username:'Sveta_akina'}}});
 expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('безлимитный доступ');
 await f.bot.handle(f.update(2,'новая тема'));await f.finish('tg-2');
 expect((await f.store.get('tg-2'))?.stage).toBe('done');
 vi.mocked(f.agents.research).mockResolvedValueOnce(otherMemes());await f.bot.handle(f.update(3,'/again'));await f.finish('tg-3');
 expect((await f.store.get('tg-3'))?.stage).toBe('done');expect(f.telegram.album).toHaveBeenCalledTimes(2);
});
it('does not grant unlimited access from a username typed in a message',async()=>{
 const f=fixture();f.store.counts.set(42,2);await f.bot.handle(f.update(1,'@Sveta_akina'));expect(await f.store.get('tg-1')).toBeNull();expect(f.store.owner).toBeNull();
});
it('shows the owner sanitized validation details for their latest failed attempt without quota or provider calls',async()=>{
 const f=fixture();await f.store.quotaExempt(42,'Sveta_akina');
 vi.mocked(f.agents.research).mockRejectedValueOnce(new ServiceError('GIGA_INVALID_JSON_RESEARCH','Не удалось разобрать ответ.',{task:'research',reason:'schema',issues:[{path:'memes.0.imageIds',code:'invalid_type'}]}));
 await f.bot.handle(f.update(1));await f.finish('tg-1');f.telegram.text.mockClear();await f.bot.handle(f.update(2,'/debug'));
 const output=JSON.stringify(f.telegram.text.mock.calls);expect(output).toContain('memes.0.imageIds');expect(output).toContain('invalid_type');expect(output).toContain('Этап: research');
 expect(f.agents.research).toHaveBeenCalledTimes(1);expect(await f.store.used(42)).toBe(0);expect(await f.store.rerollsUsed(42)).toBe(0);
});
it('does not expose diagnostics to other accounts or claim to recover old missing logs',async()=>{
 const f=fixture();await f.bot.handle(f.update(1,'/debug'));expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('доступна владельцу');
 await f.store.quotaExempt(42,'Sveta_akina');f.telegram.text.mockClear();await f.bot.handle(f.update(2,'/debug'));expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('после следующего запроса');
});
function enableImageInspection(f:ReturnType<typeof fixture>,extra=0){
 const prepared={topic:research.topic,checkedAt:research.checkedAt,sources:structuredClone(research.sources)};
 for(const s of prepared.sources)for(const image of s.images??[]){image.needsVisualAnalysis=true;image.context='Картинка без подписи';}
 for(let n=0;n<extra;n++)prepared.sources[0]!.images!.push({...prepared.sources[0]!.images![0]!,id:`extra-${n}`,url:`https://cdn.example/extra-${n}.png`});
 f.agents.prepareResearch=vi.fn(async()=>prepared);
 f.agents.inspectSourceImage=vi.fn(async(_topic:string,image:SourceImage)=>({...image,title:image.id==='s2-img1'?research.memes[1]!.name:research.memes[0].name,context:(image.id==='s2-img1'?research.memes[1]!.name:research.memes[0].name)+' — прочитанная сцена.',visualReview:'accepted' as const}));
 f.agents.finishResearch=vi.fn(async (draft:PreparedResearch)=>{
  const selected=structuredClone(research);selected.sources=draft.sources;
  selected.memes.forEach(m=>{m.imageIds=draft.sources.filter(s=>m.sourceIds.includes(s.id)).flatMap(s=>s.images??[]).filter(i=>i.visualReview==='accepted'&&i.title===m.name).map(i=>i.id);});
  if(selected.memes.some(m=>!m.imageIds?.length))throw new ServiceError('IMAGE_MATCH_NOT_FOUND','Подходящих картинок не нашлось.');return selected;
 });
 return prepared;
}
it('persists image reading separately and delivers a matched pair without repeating searches',async()=>{
 const f=fixture();enableImageInspection(f);await f.bot.handle(f.update(1));
 await f.worker.step('tg-1');expect((await f.store.get('tg-1'))?.stage).toBe('prepare');
 await f.worker.step('tg-1');await f.worker.step('tg-1');expect((await f.store.get('tg-1'))?.inspectionIndex).toBe(1);
 await f.finish('tg-1');expect(f.agents.prepareResearch).toHaveBeenCalledTimes(1);expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(2);expect(f.agents.finishResearch).toHaveBeenCalledTimes(1);expect(f.agents.research).not.toHaveBeenCalled();
 expect(f.telegram.album).toHaveBeenCalledTimes(1);expect(await f.store.used(42)).toBe(1);await f.worker.step('tg-1');expect(f.telegram.album).toHaveBeenCalledTimes(1);
});
it('skips a rejected picture and keeps looking within the original publication',async()=>{
 const f=fixture();enableImageInspection(f,1);vi.mocked(f.agents.inspectSourceImage!).mockResolvedValueOnce(null);
 await f.bot.handle(f.update(1));await f.finish('tg-1');expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(3);expect(f.telegram.album).toHaveBeenCalledTimes(1);
});
it('bounds image inspections and preserves allowance when nothing relevant can be read',async()=>{
 const f=fixture();enableImageInspection(f,14);vi.mocked(f.agents.inspectSourceImage!).mockResolvedValue(null);
 await f.bot.handle(f.update(1));await f.finish('tg-1');expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(12);expect(f.telegram.album).not.toHaveBeenCalled();expect(await f.store.used(42)).toBe(0);
});
it('never treats a provider safety refusal as permission to try other images',async()=>{
 const f=fixture();enableImageInspection(f);vi.mocked(f.agents.inspectSourceImage!).mockRejectedValueOnce(new ServiceError('GIGA_OUTPUT_BLOCKED_IMAGE_ANALYSIS','Гигачат отклонил картинку.'));
 await f.bot.handle(f.update(1));await f.finish('tg-1');expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(1);expect(f.telegram.album).not.toHaveBeenCalled();expect(await f.store.used(42)).toBe(0);
});
it('reads remaining uncaptioned images once when rich captions fail to establish the topic',async()=>{
 const f=fixture();const draft=enableImageInspection(f,2);
 for(const [n,s] of draft.sources.entries())for(const image of (s.images??[]).slice(0,1)){image.needsVisualAnalysis=false;image.visualReview='accepted';image.title=research.memes[n]!.name;}
 const finish=f.agents.finishResearch!;
 f.agents.finishResearch=vi.fn().mockRejectedValueOnce(new ServiceError('RESEARCH_INSUFFICIENT_EVIDENCE','Недостаточно фактов.')).mockImplementation(finish);
 await f.bot.handle(f.update(1));await f.finish('tg-1');
 expect(f.agents.prepareResearch).toHaveBeenCalledTimes(1);
 expect(f.agents.finishResearch).toHaveBeenCalledTimes(2);
 expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(2);
 expect((await f.store.get('tg-1'))?.inspectionFallback).toBe(true);
 expect(f.telegram.album).toHaveBeenCalledTimes(1);expect(await f.store.used(42)).toBe(1);
 const statuses=(f.telegram.text.mock.calls as unknown as Array<[number,string]>).map(call=>call[1]);
 expect(statuses.filter(s=>s==='Ресерчер ищет свежие упоминания мемов и проверяет источники…')).toHaveLength(1);
});
it('does not loop indefinitely when remaining pictures still do not establish the topic',async()=>{
 const f=fixture();enableImageInspection(f,2);
 f.agents.finishResearch=vi.fn().mockRejectedValue(new ServiceError('RESEARCH_INSUFFICIENT_EVIDENCE','Недостаточно фактов.'));
 await f.bot.handle(f.update(1));await f.finish('tg-1');
 expect(f.agents.finishResearch).toHaveBeenCalledTimes(2);expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(4);
 expect(f.telegram.album).not.toHaveBeenCalled();expect(await f.store.used(42)).toBe(0);
});
it('skips one malformed image analysis and delivers a pair from subsequent confirmed candidates',async()=>{
 const f=fixture();enableImageInspection(f,1);
 vi.mocked(f.agents.inspectSourceImage!).mockRejectedValueOnce(new ServiceError('GIGA_INVALID_JSON_IMAGE_ANALYSIS','Неверный формат.',{task:'image_analysis',reason:'schema',issues:[{code:'invalid_type',path:'name'}]}));
 await f.bot.handle(f.update(1));await f.finish('tg-1');
 expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(3);expect(f.telegram.album).toHaveBeenCalledTimes(1);expect(await f.store.used(42)).toBe(1);
 expect((await f.store.get('tg-1'))?.inspectionFormatFailures).toBe(1);
 expect((await f.store.get('tg-1'))?.inspectionDiagnostics?.issues[0]?.path).toBe('name');
});
it('bounds malformed candidate skipping and preserves quota when none can be validated',async()=>{
 const f=fixture();enableImageInspection(f,14);
 vi.mocked(f.agents.inspectSourceImage!).mockRejectedValue(new ServiceError('GIGA_INVALID_JSON_IMAGE_ANALYSIS','Неверный формат.'));
 await f.bot.handle(f.update(1));await f.finish('tg-1');
 expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(12);expect(f.telegram.album).not.toHaveBeenCalled();expect(await f.store.used(42)).toBe(0);
 expect((await f.store.get('tg-1'))?.stage).toBe('failed');
});
it.each(['GIGA_COMPLETION_HTTP_401','GIGA_COMPLETION_HTTP_429','GIGA_IMAGE_ANALYSIS_TIMEOUT'])('does not hide provider failure %s by skipping images',async code=>{
 const f=fixture();enableImageInspection(f,2);vi.mocked(f.agents.inspectSourceImage!).mockRejectedValue(new ServiceError(code,'Ошибка API.'));
 await f.bot.handle(f.update(1));await f.finish('tg-1');
 expect(f.agents.inspectSourceImage).toHaveBeenCalledTimes(1);expect((await f.store.get('tg-1'))?.error).toBe(code);expect(f.telegram.album).not.toHaveBeenCalled();
});
it('shows safe skipped-image diagnostics to the owner',async()=>{
 const f=fixture();enableImageInspection(f,1);await f.store.quotaExempt(42,'Sveta_akina');
 vi.mocked(f.agents.inspectSourceImage!).mockRejectedValueOnce(new ServiceError('GIGA_INVALID_JSON_IMAGE_ANALYSIS','Неверный формат.',{task:'image_analysis',reason:'schema',issues:[{code:'invalid_type',path:'description'}]}));
 await f.bot.handle(f.update(1));await f.finish('tg-1');await f.bot.handle(f.update(2,'/debug'));
 expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('Пропущено картинок с неверным форматом ответа: 1');
 expect(JSON.stringify(f.telegram.text.mock.calls)).toContain('Разбор картинки: description: invalid_type');
});

it('shows evidence-selection diagnostics and source titles to the owner for an empty research result',async()=>{
 const f=fixture();enableImageInspection(f);await f.store.quotaExempt(42,'Sveta_akina');
 f.agents.finishResearch=vi.fn().mockRejectedValue(new ServiceError('RESEARCH_INSUFFICIENT_EVIDENCE','Нет пары по теме.',{task:'research',reason:'no_relevant_memes',issues:[],selection:{sources:2,candidates:2,eligible:2,accepted:2,rejected:0,unavailable:0,pending:0}}));
 await f.bot.handle(f.update(1));await f.finish('tg-1');await f.bot.handle(f.update(2,'/debug'));
 const output=JSON.stringify(f.telegram.text.mock.calls);
 expect(output).toContain('Причина: no_relevant_memes');expect(output).toContain('Источников: 2. Картинок: 2');expect(output).toContain('Публикации в подборке:');expect(output).toContain('https://example.org/one');expect(output).not.toContain('Подробности проверки структуры не сохранены');
});
