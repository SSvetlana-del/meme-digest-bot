import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rootCertificates } from 'node:tls';
import { Agent, EnvHttpProxyAgent, fetch as secureFetch, type Dispatcher } from 'undici';
import { z } from 'zod';
import { gigaFailure,ServiceError } from './errors.js';
import { completeWithFallback,configuredBase,type GigaBase,type GigaRequestBudget } from './gigachat-api.js';
import {functionSchema,runStructured,type JSONSchema} from './structured.js';

let cachedToken: { token: string; until: number } | undefined;
let dispatcher: Dispatcher | undefined;
let activeBase:GigaBase|undefined;
function transport() {
  if (!dispatcher) {
    const extra = process.env.GIGACHAT_CA_BASE64
      ? Buffer.from(process.env.GIGACHAT_CA_BASE64, 'base64').toString('utf8')
      : process.env.GIGACHAT_CA_FILE ? readFileSync(process.env.GIGACHAT_CA_FILE, 'utf8') : readFileSync(new URL('../certs/russian_trusted_root_ca.pem', import.meta.url), 'utf8');
    const inherited = process.env.NODE_EXTRA_CA_CERTS ? readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8') : '';
    const ca = [...rootCertificates, ...(inherited ? [inherited] : []), ...(extra ? [extra] : [])];
    dispatcher = process.env.HTTPS_PROXY || process.env.HTTP_PROXY
      ? new EnvHttpProxyAgent({ requestTls: { ca }, proxyTls: { ca } })
      : new Agent({ connect: { ca } });
  }
  return dispatcher;
}
async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.until > Date.now() + 60_000) return cachedToken.token;
  const credentials = process.env.GIGACHAT_CREDENTIALS;
  if (!credentials?.trim()) throw new ServiceError('GIGA_MISSING_CREDENTIALS','Не заполнена GIGACHAT_CREDENTIALS в Vercel.');
  if (/^Basic\s/i.test(credentials.trim())) throw new ServiceError('GIGA_KEY_PREFIX','Удалите префикс Basic из GIGACHAT_CREDENTIALS в Vercel и выполните Redeploy.');
  let response;
  try { response = await secureFetch('https://ngw.devices.sberbank.ru:9443/api/v2/oauth', {
    method: 'POST', dispatcher: transport(), signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Basic ${credentials.trim()}`, RqUID: randomUUID(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ scope: process.env.GIGACHAT_SCOPE || 'GIGACHAT_API_PERS' }).toString(),
  }); } catch(error) { throw gigaFailure('oauth',undefined,error); }
  if (!response.ok) { await response.body?.cancel(); throw gigaFailure('oauth',response.status); }
  const parsed = z.object({ access_token: z.string(), expires_at: z.number() }).parse(await response.json());
  cachedToken = { token: parsed.access_token, until: parsed.expires_at };
  return parsed.access_token;
}
async function complete(system:string,input:unknown,extra:Record<string,unknown>={},budget?:GigaRequestBudget){
 const token=await accessToken();let result;
 try{
  result=await completeWithFallback(token,{model:process.env.GIGACHAT_MODEL?.trim()||'GigaChat',temperature:0.1,max_tokens:2500,
   messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(input)}],...extra,
  },activeBase??configuredBase(process.env.GIGACHAT_BASE_URL),(url,init)=>secureFetch(url,{...init,dispatcher:transport()}),budget);
 }catch(error){if(error instanceof ServiceError&&error.code==='GIGA_COMPLETION_HTTP_401')cachedToken=undefined;throw error;}
 activeBase=result.base;
 const reply=z.object({choices:z.array(z.object({message:z.object({content:z.string().nullable().optional(),function_call:z.object({name:z.string(),arguments:z.unknown()}).optional()}),finish_reason:z.string().optional()})).min(1)}).parse(result.data).choices[0]!;
 return {...reply,requestId:result.requestId,base:result.base};
}
type ResearchOperation='research_queries'|'research_sources';
function blocked(reply:{requestId?:string;base:GigaBase},operation?:ResearchOperation):ServiceError{
 const code='GIGA_OUTPUT_BLOCKED'+(operation?'_'+operation.toUpperCase():'');
 // Only technical metadata; never log prompts, source bodies, credentials or refusal text.
 console.warn('GigaChat provider refusal',{code,requestId:reply.requestId,base:reply.base});
 const hint=operation==='research_queries'?'Гигачат отклонил составление поисковых запросов по этой теме.':operation==='research_sources'?'Гигачат отклонил разбор найденных публикаций. Это не означает, что ваша тема запрещена.':'Гигачат отклонил этот материал.';
 return new ServiceError(code,hint);
}
export async function gigaText(system:string,input:unknown):Promise<string>{
 const reply=await complete(system,input,{function_call:'none'});
 if(reply.finish_reason==='blacklist')throw blocked(reply);
 if(!reply.message.content?.trim())throw new ServiceError('GIGA_EMPTY_RESPONSE','Гигачат вернул пустой ответ.');
 return reply.message.content.trim();
}
export async function gigaJSON<T>(system:string,input:unknown,schema:z.ZodType<T>,operation?:ResearchOperation,onTimeoutRetry?:()=>Promise<void>):Promise<T>{
 const spec=z.toJSONSchema(schema) as JSONSchema;
 const budget:GigaRequestBudget={deadline:Date.now()+(operation==='research_sources'?150000:operation==='research_queries'?60000:70000),timeoutMs:operation==='research_sources'?65000:35000,timeoutRetriesLeft:operation?1:0,onTimeoutRetry};
 // Research has nested enums, lengths and arrays: pass its complete schema to
 // native structured output first, rather than dropping constraints for function parameters.
 let mode:'function'|'json_schema'=operation==='research_sources'?'json_schema':'function';
 let compatibilityFallbackUsed=false;
 return runStructured(schema,async(repair,attempt)=>{
  const instructions=system+(mode==='function'?'\nВерни результат через функцию provide_result. Это только контейнер структурированных данных, внешние действия не выполняются.':'\nВерни только JSON по заданной схеме.')+(repair?'\nИсправь конкретные ошибки из validationIssues, сохрани проверенные факты, не выдумывай новые поля или источники.':'');
  const payload=repair?{originalInput:input,previousOutput:repair.previous,validationIssues:repair.issues,validationSchema:spec}:input;
  const options=()=>mode==='function'?{
   max_tokens:attempt?6000:4096,function_call:{name:'provide_result'},functions:[{name:'provide_result',description:'Return validated structured result from the provided source data.',parameters:functionSchema(spec)}],
  }:{max_tokens:attempt?6000:4096,response_format:{type:'json_schema',schema:spec,strict:true},function_call:'none'};
  let reply;
  try{reply=await complete(instructions,payload,options(),budget);}
  catch(error){
   if(!compatibilityFallbackUsed&&error instanceof ServiceError&&['GIGA_COMPLETION_HTTP_400','GIGA_COMPLETION_HTTP_422'].includes(error.code)){
    compatibilityFallbackUsed=true;mode=mode==='function'?'json_schema':'function';
    const format=mode==='function'?'\nВерни результат через функцию provide_result.':'\nВерни только JSON по заданной схеме.';
    reply=await complete(system+format,payload,options(),budget);
   }else throw error;
  }
  if(reply.finish_reason==='blacklist')throw blocked(reply,operation);
  const call=reply.message.function_call;
  if(call&&call.name!=='provide_result')throw new ServiceError('GIGA_UNEXPECTED_FUNCTION','Гигачат вернул неизвестную структуру ответа.');
  return {value:call?.arguments??reply.message.content??'',finishReason:reply.finish_reason};
 }).catch(error=>{
  if(operation&&error instanceof ServiceError&&error.code==='GIGA_COMPLETION_TIMEOUT'){
   const code=`GIGA_COMPLETION_TIMEOUT_${operation.toUpperCase()}`;
   console.warn('GigaChat research timeout',{code});
   throw new ServiceError(code,operation==='research_sources'?'Не удалось дождаться разбора публикаций от Гигачата. Попробуйте позже.':'Не удалось дождаться поисковых запросов от Гигачата. Попробуйте позже.');
  }
  throw error;
 });
}
