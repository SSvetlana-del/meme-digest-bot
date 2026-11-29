import {beforeEach,it,expect} from 'vitest';
import RedisMock from 'ioredis-mock';
import type {Redis} from '@upstash/redis';
import {Store} from '../src/store.js';
import type {Job} from '../src/job.js';
const client=new RedisMock();
// ioredis-mock executes Lua but omits Redis cjson. This test shim decodes the only
// JSON field read by COMPLETE; the production quota/checkpoint script stays unchanged.
const jsonShim=`local cjson={decode=function(raw) return {stage=string.match(raw, '"stage"%s*:%s*"([^"]*)"')} end}\n`;
const adapter={
 eval:(script:string,keys:string[],args:(string|number)[])=>client.eval(jsonShim+script,keys.length,...keys,...args),
 get:async(key:string)=>{const value=await client.get(key);if(value===null)return null;try{return JSON.parse(value);}catch{return value;}},
 set:(key:string,value:unknown,opts:{ex?:number;nx?:boolean})=>{
  const text=typeof value==='string'?value:JSON.stringify(value);
  if(opts.ex)return opts.nx?client.set(key,text,'EX',opts.ex,'NX'):client.set(key,text,'EX',opts.ex);
  return opts.nx?client.set(key,text,'NX'):client.set(key,text);
 },
 hget:(key:string,field:string)=>client.hget(key,field),del:(key:string)=>client.del(key),
};
const store=new Store(adapter as unknown as Redis);
const job=(id:number,mode:Job['mode']='new',topic=`тема ${id}`):Job=>({id:`tg-${id}`,userId:42,chatId:42,topic,mode,stage:'moderate',createdAt:'2026-11-29'});
beforeEach(async()=>{await client.flushall();});
it('executes the two-topic plus one-reroll quota atomically and settles duplicate receipts once',async()=>{
 for(const id of [1,2]){const j=job(id);expect(await store.begin(j)).toBe('started');await store.complete(j);await store.complete(j);}
 expect(await store.used(42)).toBe(2);expect(await store.begin(job(3))).toBe('limit');
 const repeat=job(4,'again','тема 1');expect(await store.begin(repeat)).toBe('started');
 expect(await store.begin(repeat)).toBe('duplicate');expect(await store.begin(job(5,'again','тема 2'))).toBe('busy');
 await store.complete(repeat);await store.complete(repeat);
 expect(await store.rerollsUsed(42)).toBe(1);expect(await store.used(42)).toBe(2);
 expect(await store.begin(job(6,'again','тема 2'))).toBe('reroll_limit');
 expect(await client.ttl('rerolls:42')).toBe(-1);expect(await client.ttl('topics:42')).toBe(-1);
});
it('does not consume reroll on failure and protects uncertain delivery from concurrent new work',async()=>{
 const j=job(1);await store.begin(j);await store.complete(j);
 const repeat=job(2,'again',j.topic);await store.begin(repeat);await store.fail(repeat);
 expect(await store.rerollsUsed(42)).toBe(0);expect((await store.last(42))?.id).toBe(j.id);
 const retry=job(3,'again',j.topic);expect(await store.begin(retry)).toBe('started');await store.fail(retry,true);
 expect(await store.begin(job(4,'again',j.topic))).toBe('busy');expect(await store.rerollsUsed(42)).toBe(0);
 await store.complete(retry);await store.complete(retry);expect(await store.rerollsUsed(42)).toBe(1);
});
it('indexes topics case-insensitively and does not charge an expired repeated topic as a new one',async()=>{
 const j=job(1,'new','Мемы про котов!');await store.begin(j);await store.complete(j);
 expect((await store.topic(42,'мемы ПРО котов'))?.id).toBe(j.id);
 expect(await store.begin(job(2,'new','МЕМЫ про котов'))).toBe('same_topic');
 await client.del(`job:${j.id}`);
 expect(await store.topic(42,j.topic)).toBeNull();expect(await store.begin(job(3,'new',j.topic))).toBe('same_topic');expect(await store.used(42)).toBe(1);
});
it('keeps existing topic counters and grants the new single reroll allowance without reset',async()=>{
 await client.set('used:42','2');
 const j=job(1,'again','старая тема');expect(await store.rerollsUsed(42)).toBe(0);expect(await store.begin(j)).toBe('started');await store.complete(j);
 expect(await store.used(42)).toBe(2);expect(await store.rerollsUsed(42)).toBe(1);
});
it('pins the verified owner ID and bypasses both quotas without bypassing the active job lock',async()=>{
 expect(await store.quotaExempt(42,'Sveta_akina')).toBe(true);
 await client.set('used:42','20');await client.set('rerolls:42','20');
 const j=job(1);expect(await store.begin(j)).toBe('started');
 expect(await store.begin(job(2))).toBe('busy');expect(await store.begin(j)).toBe('duplicate');await store.complete(j);
 expect(await store.begin(job(3,'new',j.topic))).toBe('started');await store.complete(job(3,'new',j.topic));
 expect(await store.begin(job(4,'again',j.topic))).toBe('started');
 expect(await client.ttl('quota-exempt:sveta_akina')).toBe(-1);
});
it('does not transfer access when the username changes hands and does not trust text or lookalikes',async()=>{
 expect(await store.quotaExempt(43,'sveta_akina_fake')).toBe(false);expect(await store.quotaExempt(43)).toBe(false);
 expect(await store.quotaExempt(42,'Sveta_akina')).toBe(true);
 expect(await store.quotaExempt(42,'new_username')).toBe(true);expect(await store.quotaExempt(43,'Sveta_akina')).toBe(false);
 const other={...job(1),userId:43,chatId:43};await client.set('used:43','2');expect(await store.begin(other)).toBe('limit');
});
it('retains the latest failed attempt for diagnosis while preserving the last successful post',async()=>{
 const initial=job(1);await store.begin(initial);await store.complete(initial);
 const failed=job(2);await store.begin(failed);await store.fail({...failed,error:'GIGA_INVALID_JSON_RESEARCH',failedStage:'research',errorDiagnostics:{task:'research',reason:'schema',issues:[{path:'memes.0.summary',code:'too_small'}]}});
 expect((await store.last(42))?.id).toBe(initial.id);expect((await store.lastAttempt(42))?.errorDiagnostics?.issues).toEqual([{path:'memes.0.summary',code:'too_small'}]);
 expect(await store.lastAttempt(43)).toBeNull();expect(await client.ttl('last-attempt:42')).toBeGreaterThan(0);
});
