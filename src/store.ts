import { Redis } from '@upstash/redis';
import { config, RETENTION_SECONDS } from './config.js';
import type { Job } from './job.js';
import {topicKey} from './topics.js';
export interface StorePort {
 begin(job:Job):Promise<'started'|'duplicate'|'busy'|'limit'|'reroll_limit'|'same_topic'>;
 get(id:string):Promise<Job|null>; save(job:Job):Promise<void>;
 lock(id:string,token:string):Promise<boolean>; unlock(id:string,token:string):Promise<void>;
 complete(job:Job):Promise<void>;fail(job:Job,uncertain?:boolean):Promise<void>;
 last(user:number):Promise<Job|null>;used(user:number):Promise<number>;
 rerollsUsed(user:number):Promise<number>;topic(user:number,topic:string):Promise<Job|null>;
 quotaExempt(user:number,username?:string):Promise<boolean>;
 lastAttempt(user:number):Promise<Job|null>;
 editing(user:number,value?:boolean):Promise<boolean>;
}
const BEGIN=`
if redis.call('EXISTS',KEYS[1])==1 then return 'duplicate' end
if redis.call('EXISTS',KEYS[2])==1 then return 'busy' end
if ARGV[6]~='1' then
if ARGV[3]=='again' and tonumber(redis.call('GET',KEYS[4]) or '0')>=1 then return 'reroll_limit' end
if ARGV[3]=='new' and redis.call('HEXISTS',KEYS[5],ARGV[5])==1 then return 'same_topic' end
if ARGV[3]=='new' and tonumber(redis.call('GET',KEYS[3]) or '0')>=2 then return 'limit' end
end
redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[4])
redis.call('SET',KEYS[2],ARGV[2],'EX',3600)
redis.call('SET',KEYS[6],ARGV[2],'EX',ARGV[4])
return 'started'`;
const COMPLETE=`
local raw=redis.call('GET',KEYS[1]); if not raw then return 0 end
local prev=cjson.decode(raw); if prev.stage=='done' then return 0 end
redis.call('SET',KEYS[1],ARGV[1],'EX',ARGV[3])
if ARGV[4]=='new' then redis.call('INCR',KEYS[3]) end
if ARGV[4]=='again' then redis.call('INCR',KEYS[5]) end
if ARGV[4]=='new' or ARGV[4]=='again' then redis.call('HSET',KEYS[6],ARGV[5],ARGV[2]) end
redis.call('SET',KEYS[4],ARGV[2],'EX',ARGV[3])
if redis.call('GET',KEYS[2])==ARGV[2] then redis.call('DEL',KEYS[2]) end
return 1`;
export class Store implements StorePort {
 private redis:Redis;
 constructor(redis?:Redis){this.redis=redis??new Redis({url:config().UPSTASH_REDIS_REST_URL,token:config().UPSTASH_REDIS_REST_TOKEN});}
 async begin(job:Job){const exempt=await this.quotaExempt(job.userId);return await this.redis.eval(BEGIN,[`job:${job.id}`,`active:${job.userId}`,`used:${job.userId}`,`rerolls:${job.userId}`,`topics:${job.userId}`,`last-attempt:${job.userId}`],[JSON.stringify(job),job.id,job.mode,RETENTION_SECONDS,topicKey(job.topic),exempt?'1':'0']) as Awaited<ReturnType<StorePort['begin']>>;}
 async get(id:string){return this.redis.get<Job>(`job:${id}`);}
 async save(job:Job){await this.redis.set(`job:${job.id}`,job,{ex:RETENTION_SECONDS});}
 async lock(id:string,token:string){return (await this.redis.set(`lock:${id}`,token,{nx:true,ex:310}))==='OK';}
 async unlock(id:string,token:string){await this.redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",[`lock:${id}`],[token]);}
 async complete(job:Job){await this.redis.eval(COMPLETE,[`job:${job.id}`,`active:${job.userId}`,`used:${job.userId}`,`last:${job.userId}`,`rerolls:${job.userId}`,`topics:${job.userId}`],[JSON.stringify({...job,stage:'done'}),job.id,RETENTION_SECONDS,job.mode,topicKey(job.topic)]);}
 async fail(job:Job,uncertain=false){
  await this.save({...job,stage:uncertain?'uncertain':'failed'});
  // An uncertain delivery keeps its reservation. Do not auto-send a duplicate album.
  if(!uncertain)await this.redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",[`active:${job.userId}`],[job.id]);
 }
 async last(user:number){const id=await this.redis.get<string>(`last:${user}`);return id?this.get(id):null;}
 async lastAttempt(user:number){const id=await this.redis.get<string>(`last-attempt:${user}`);return id?this.get(id):null;}
 async used(user:number){return Number(await this.redis.get<number>(`used:${user}`)??0);}
 async rerollsUsed(user:number){return Number(await this.redis.get<number>(`rerolls:${user}`)??0);}
 async quotaExempt(user:number,username?:string){
  if(!Number.isSafeInteger(user)||user<=0)return false;
  const key='quota-exempt:sveta_akina';
  let owner=await this.redis.get<string|number>(key);
  // Username comes only from a verified Telegram webhook, never from message text.
  // Pin the numeric ID once, so renames or a later username reassignment cannot transfer access.
  if(owner===null&&username?.toLowerCase()==='sveta_akina'){
   await this.redis.set(key,String(user),{nx:true});owner=await this.redis.get<string|number>(key);
  }
  return owner!==null&&String(owner)===String(user);
 }
 async topic(user:number,topic:string){const id=await this.redis.hget<string>(`topics:${user}`,topicKey(topic));return id?this.get(id):null;}
 async editing(user:number,value?:boolean){
  if(value!==undefined){if(value)await this.redis.set(`edit:${user}`,1,{ex:3600});else await this.redis.del(`edit:${user}`);return value;}
  return Boolean(await this.redis.get(`edit:${user}`));
 }
}
