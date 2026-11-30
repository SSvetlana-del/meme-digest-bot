import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rootCertificates } from 'node:tls';
import { Agent, EnvHttpProxyAgent, FormData as UploadFormData, fetch as secureFetch, type Dispatcher } from 'undici';
import { z } from 'zod';
import { gigaFailure,ServiceError } from './errors.js';
import { completeWithFallback,configuredBase,GIGA_BASES,type GigaBase,type GigaRequestBudget } from './gigachat-api.js';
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
async function complete(system:string,input:unknown,extra:Record<string,unknown>={},budget?:GigaRequestBudget,attachments?:string[],model?:string){
 const token=await accessToken();let result;
 try{
  result=await completeWithFallback(token,{model:model||process.env.GIGACHAT_MODEL?.trim()||'GigaChat',temperature:0.1,max_tokens:2500,
   messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(input),...(attachments?.length?{attachments}:{})}],...extra,
  },activeBase??configuredBase(process.env.GIGACHAT_BASE_URL),(url,init)=>secureFetch(url,{...init,dispatcher:transport()}),budget);
 }catch(error){if(error instanceof ServiceError&&error.code==='GIGA_COMPLETION_HTTP_401')cachedToken=undefined;throw error;}
 activeBase=result.base;
 const reply=z.object({choices:z.array(z.object({message:z.object({content:z.string().nullable().optional(),function_call:z.object({name:z.string(),arguments:z.unknown()}).optional()}),finish_reason:z.string().optional()})).min(1)}).parse(result.data).choices[0]!;
 return {...reply,requestId:result.requestId,base:result.base};
}
type ResearchOperation='research_queries'|'research_sources'|'image_analysis';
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
export async function gigaJSON<T>(system:string,input:unknown,schema:z.ZodType<T>,operation?:ResearchOperation,onTimeoutRetry?:()=>Promise<void>,attachments?:string[],model?:string):Promise<T>{
 const spec=z.toJSONSchema(schema) as JSONSchema;
 const budget:GigaRequestBudget={deadline:Date.now()+(operation==='research_sources'?150000:operation==='research_queries'?60000:operation==='image_analysis'?90000:70000),timeoutMs:operation==='research_sources'?65000:operation==='image_analysis'?60000:35000,timeoutRetriesLeft:operation?.startsWith('research_')?1:0,onTimeoutRetry};
 // Research has nested enums, lengths and arrays: pass its complete schema to
 // native structured output first, rather than dropping constraints for function parameters.
 let mode:'function'|'json_schema'|'plain_json'=attachments?.length?'plain_json':operation==='research_sources'||operation==='image_analysis'?'json_schema':'function';
 let compatibilityFallbackUsed=false;
 const bindingRules=operation==='research_sources'?'\nimageCatalog связывает точные imageId, sourceId и заголовки. sourceIds и imageIds всегда массивы строк, даже для одного элемента: sourceIds: ["s1"], imageIds: ["s1-img1"]. Не используй null, числа, объекты или отдельное поле sourceId вместо sourceIds. При image_name_mismatch исправь name: название должно дословно встречаться в title/context именно выбранных изображений, без собственного перевода. При image_source_mismatch проверь соответствие imageIds и sourceIds по каталогу. image_pair_missing означает, что не получается выбрать две разные картинки: одному мему нужны два подтверждённых варианта, двум мемам — по одной своей картинке. duplicate_meme означает повтор названия. evidence_quote_mismatch означает, что цитата не найдена в указанном источнике: скопируй непрерывный фрагмент title/excerpt/images.context дословно и проверь sourceId. Не придумывай подтверждение. Если подтверждённой пары нет, верни memes: []; не выбирай случайные иллюстрации.':'';
 return runStructured(schema,async(repair,attempt)=>{
  // A rejected reply gets one different structured transport, not the same malformed format again.
  if(repair&&mode==='json_schema'&&!compatibilityFallbackUsed){mode='function';compatibilityFallbackUsed=true;}
  const instructions=system+bindingRules+(mode==='function'?'\nВерни результат через функцию provide_result. Это только контейнер структурированных данных, внешние действия не выполняются.':'\nВерни только JSON по заданной схеме.')+(repair?'\nИсправь конкретные ошибки из validationIssues, сохрани проверенные факты, не выдумывай новые поля или источники.':'');
  const payload=repair?{originalInput:input,previousOutput:repair.previous,validationIssues:repair.issues,validationSchema:spec}:mode==='plain_json'?{data:input,validationSchema:spec}:input;
  const options=()=>mode==='function'?{
   max_tokens:attempt?6000:4096,function_call:{name:'provide_result'},functions:[{name:'provide_result',description:'Return validated structured result from the provided source data.',parameters:functionSchema(spec)}],
  }:mode==='json_schema'?{max_tokens:attempt?6000:4096,response_format:{type:'json_schema',schema:spec,strict:true},function_call:'none'}:{max_tokens:attempt?6000:4096,function_call:'none'};
  let reply;
  try{reply=await complete(instructions,payload,options(),budget,attachments,model);}
  catch(error){
   if(mode!=='plain_json'&&!compatibilityFallbackUsed&&error instanceof ServiceError&&['GIGA_COMPLETION_HTTP_400','GIGA_COMPLETION_HTTP_422'].includes(error.code)){
    compatibilityFallbackUsed=true;mode=mode==='function'?'json_schema':'function';
    const format=mode==='function'?'\nВерни результат через функцию provide_result.':'\nВерни только JSON по заданной схеме.';
    reply=await complete(system+bindingRules+format,payload,options(),budget,attachments,model);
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
   throw new ServiceError(code,operation==='research_sources'?'Не удалось дождаться разбора публикаций от Гигачата. Попробуйте позже.':operation==='image_analysis'?'Не удалось дождаться чтения картинки от Гигачата. Попробуйте позже.':'Не удалось дождаться поисковых запросов от Гигачата. Попробуйте позже.');
  }
  throw error;
 });
}
/** Read a supplied image; never invoke image generation. Uploaded public files are removed afterwards. */
export async function gigaImageJSON<T>(system:string,input:unknown,schema:z.ZodType<T>,image:{bytes:Uint8Array;contentType:string},model?:string):Promise<T>{
 if(!image.bytes.length||image.bytes.length>8000000||!['image/jpeg','image/png'].includes(image.contentType))throw new ServiceError('GIGA_IMAGE_FORMAT','Не удалось прочитать формат найденной картинки.');
 const token=await accessToken();const preferred=activeBase??configuredBase(process.env.GIGACHAT_BASE_URL);
 let uploaded:{id:string;base:GigaBase}|undefined;
 for(const base of [preferred,...GIGA_BASES.filter(b=>b!==preferred)]){
  const form=new UploadFormData();form.set('purpose','general');form.set('file',new Blob([Buffer.from(image.bytes)],{type:image.contentType}),image.contentType==='image/png'?'meme.png':'meme.jpg');
  let response;
  try{response=await secureFetch(`${base}/files`,{method:'POST',dispatcher:transport(),headers:{Authorization:`Bearer ${token}`},body:form,signal:AbortSignal.timeout(25000)});}catch{throw new ServiceError('GIGA_IMAGE_UPLOAD_FAILED','Не удалось передать найденную картинку Гигачату для чтения.');}
  if(!response.ok){await response.body?.cancel();if(response.status===404)continue;throw new ServiceError(`GIGA_IMAGE_UPLOAD_HTTP_${response.status}`,'Гигачат не принял картинку для чтения.');}
  const file=z.object({id:z.string().regex(/^[A-Za-z0-9_-]{1,120}$/)}).parse(await response.json());uploaded={id:file.id,base};activeBase=base;break;
 }
 if(!uploaded)throw new ServiceError('GIGA_IMAGE_UPLOAD_NOT_FOUND','API загрузки картинок Гигачата недоступен.');
 try{return await gigaJSON(system,input,schema,'image_analysis',undefined,[uploaded.id],model);}
 catch(error){
  if(error instanceof ServiceError&&['GIGA_COMPLETION_HTTP_400','GIGA_COMPLETION_HTTP_422'].includes(error.code))throw new ServiceError('GIGA_IMAGE_REQUEST_REJECTED','Гигачат не принял запрос с картинкой. Нужно проверить поддержку изображений текущей моделью.');
  throw error;
 }
 finally{
  try{const response=await secureFetch(`${uploaded.base}/files/${uploaded.id}/delete`,{method:'POST',dispatcher:transport(),headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000)});await response.body?.cancel();if(!response.ok)console.warn('GigaChat image cleanup failed');}catch{console.warn('GigaChat image cleanup failed');}
 }
}
