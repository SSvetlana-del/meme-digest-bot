import { gigaFailure,ServiceError,networkCode } from './errors.js';
export const GIGA_BASES=['https://api.giga.chat/v1','https://gigachat.devices.sberbank.ru/api/v1'] as const;
export type GigaBase=typeof GIGA_BASES[number];
interface ApiResponse {ok:boolean;status:number;json():Promise<unknown>;body?:{cancel():Promise<void>}|null;headers?:{get(name:string):string|null}}
export type ApiRequest=(url:string,init:{method:'GET'|'POST';headers:Record<string,string>;body?:string;signal:AbortSignal})=>Promise<ApiResponse>;
/** Shared across structured-output repair and format fallback; never reset on retry. */
export interface GigaRequestBudget {deadline:number;timeoutMs:number;timeoutRetriesLeft:number;onTimeoutRetry?:()=>Promise<void>}
export function configuredBase(value?:string):GigaBase {
 const base=value?.trim().replace(/\/$/,'')||GIGA_BASES[0];
 if(!GIGA_BASES.includes(base as GigaBase))throw new ServiceError('GIGA_API_NOT_ALLOWED','GIGACHAT_BASE_URL должен указывать на официальный API Гигачата.');
 return base as GigaBase;
}
export async function completeWithFallback(token:string,payload:Record<string,unknown>,preferred:GigaBase,request:ApiRequest,budget?:GigaRequestBudget):Promise<{data:unknown;base:GigaBase;requestId?:string}>{
 const policy=budget??{deadline:Date.now()+70000,timeoutMs:35000,timeoutRetriesLeft:0};
 const bases=[preferred,...GIGA_BASES.filter(base=>base!==preferred)];
 for(const base of bases){
  for(;;){
   const remaining=policy.deadline-Date.now();
   if(remaining<=0)throw gigaFailure('completion',undefined,{name:'TimeoutError'});
   let response:ApiResponse;
   try{
    response=await request(`${base}/chat/completions`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(Math.max(1,Math.floor(Math.min(policy.timeoutMs,remaining))))});
    if(response.ok){
     const data=await response.json();
     const value=response.headers?.get('x-request-id');
     const requestId=value&&/^[A-Za-z0-9_.:-]{1,160}$/.test(value)?value:undefined;
     return {data,base,requestId};
    }
   }catch(error){
    if(networkCode(error)==='TIMEOUT'&&policy.timeoutRetriesLeft>0&&policy.deadline-Date.now()>1000){
     policy.timeoutRetriesLeft--;
     console.warn('GigaChat timeout retry',{base});
     try{await policy.onTimeoutRetry?.();}catch{/* A status failure must not discard the bounded retry. */}
     continue;
    }
    if(error instanceof SyntaxError)throw new ServiceError('GIGA_API_RESPONSE_INVALID','Гигачат вернул повреждённый ответ API. Попробуйте позже.');
    throw gigaFailure('completion',undefined,error);
   }
   await response.body?.cancel();
   // Only a 404 changes endpoints. Timeouts retry the same endpoint once, if enabled.
   if(response.status!==404)throw gigaFailure('completion',response.status);
   break;
  }
 }
 const available=new Set<string>();
 for(const base of bases){
  try{
   const remaining=policy.deadline-Date.now();if(remaining<=0)break;
   const response=await request(`${base}/models`,{method:'GET',headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(Math.max(1,Math.floor(Math.min(8000,remaining))))});
   if(!response.ok){await response.body?.cancel();continue;}
   const data=await response.json() as {data?:{id?:unknown}[]};
   if(Array.isArray(data.data))for(const model of data.data){if(typeof model.id==='string'&&/^[A-Za-z0-9_.:-]{1,120}$/.test(model.id))available.add(model.id);}
  }catch{/* A failure to list models must not replace the original 404 with a fabricated cause. */}
 }
 const model=String(payload.model??'');
 if(available.size&&!available.has(model))throw new ServiceError('GIGA_MODEL_UNAVAILABLE',`Указанная GIGACHAT_MODEL недоступна этому ключу. Доступные модели: ${[...available].slice(0,10).join(', ')}. Укажите подходящее имя в Vercel и выполните Redeploy.`);
 throw new ServiceError('GIGA_API_NOT_FOUND','Оба официальных API-адреса вернули 404. Нужна проверка доступа проекта к API.'+(available.size?' Указанная модель есть в списке доступных.':''));
}
