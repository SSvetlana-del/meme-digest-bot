import {z} from 'zod';
export type JSONSchema=Record<string,unknown>;
/** Keep the portable JSON Schema subset supported by GigaChat custom functions. Validation remains in Zod. */
export function functionSchema(schema:JSONSchema):JSONSchema{
 const out:JSONSchema={};
 for(const key of ['type','description','enum','required'])if(schema[key]!==undefined)out[key]=schema[key];
 if(schema.properties&&typeof schema.properties==='object')out.properties=Object.fromEntries(Object.entries(schema.properties as JSONSchema).map(([name,value])=>[name,functionSchema(value as JSONSchema)]));
 if(schema.items&&typeof schema.items==='object')out.items=functionSchema(schema.items as JSONSchema);
 if(schema.anyOf&&Array.isArray(schema.anyOf))out.anyOf=schema.anyOf.map(s=>functionSchema(s as JSONSchema));
 return out;
}
function cleanSyntax(text:string):string{
 let out='',quoted=false,escaped=false;
 for(let i=0;i<text.length;i++){
  const c=text[i]!;
  if(quoted){
   if(c.charCodeAt(0)<32){out+=JSON.stringify(c).slice(1,-1);escaped=false;continue;}
   out+=c;if(escaped){escaped=false;continue;}if(c==='\\'){escaped=true;continue;}if(c==='"')quoted=false;
  }else{
   if(c==='"'){quoted=true;out+=c;continue;}
   if(c===','){let j=i+1;while(/\s/.test(text[j]??'')&&j<text.length)j++;if(text[j]==='}'||text[j]===']')continue;}
   out+=c;
  }
 }
 return out;
}
/** Parse only a unique complete JSON value; never eval, invent fields, or repair ambiguous unescaped quotes. */
export function parseStructured(value:unknown):unknown{
 if(typeof value!=='string')return value;
 let text=value.replace(/^\uFEFF/,'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim();
 try{const parsed:unknown=JSON.parse(cleanSyntax(text));return typeof parsed==='string'?parseStructured(parsed):parsed;}catch{}
 const candidates:unknown[]=[];let start=-1,quoted=false,escaped=false;const stack:string[]=[];
 for(let i=0;i<text.length;i++){
  const c=text[i]!;
  if(start<0){if(c==='{'||c==='['){start=i;stack.push(c);}continue;}
  if(quoted){if(escaped){escaped=false;continue;}if(c==='\\'){escaped=true;continue;}if(c==='"')quoted=false;continue;}
  if(c==='"'){quoted=true;continue;}
  if(c==='{'||c==='[')stack.push(c);
  else if(c==='}'||c===']'){
   const open=stack.pop();if(open!==(c==='}'?'{':'['))throw new Error('Mismatched JSON brackets');
   if(!stack.length){try{candidates.push(JSON.parse(cleanSyntax(text.slice(start,i+1))));}catch{throw new Error('Invalid JSON syntax');}start=-1;}
  }
 }
 if(candidates.length!==1||start>=0)throw new Error('Expected one complete JSON object');return candidates[0];
}
/** Accept reference envelopes only when their entire contents are known enum IDs. */
function referenceArray(value:unknown,items:JSONSchema|undefined):unknown{
 const allowed=items?.enum;
 if(items?.type!=='string'||!Array.isArray(allowed))return value;
 const unwrap=(item:unknown):unknown=>{
  if(item&&typeof item==='object'&&!Array.isArray(item)){
   const keys=Object.keys(item);if(keys.length===1&&['id','sourceId','imageId'].includes(keys[0]!))return (item as Record<string,unknown>)[keys[0]!];
  }
  return item;
 };
 let candidate=value;
 if(typeof value==='string'&&value.trim().startsWith('[')){try{candidate=JSON.parse(value);}catch{return value;}}
 const array=Array.isArray(candidate)?candidate.map(unwrap):[unwrap(candidate)];
 return array.length&&array.every(id=>typeof id==='string'&&allowed.includes(id))?array:value;
}
/** Restore source references only from explicit evidence, never from the whole source catalog. */
function explicitResearchReferences(value:unknown,schema:JSONSchema):unknown{
 if(!value||typeof value!=='object'||Array.isArray(value))return value;
 const root=value as Record<string,unknown>;if(!Array.isArray(root.memes))return value;
 const props=(((schema.properties as JSONSchema|undefined)?.memes as JSONSchema|undefined)?.items as JSONSchema|undefined)?.properties as Record<string,JSONSchema>|undefined;
 const allowed=(props?.sourceIds?.items as JSONSchema|undefined)?.enum;
 if(!Array.isArray(allowed))return value;
 return {...root,memes:root.memes.map(m=>{
  if(!m||typeof m!=='object'||Array.isArray(m))return m;
  const meme=m as Record<string,unknown>;
  if(meme.sourceIds!==undefined&&meme.sourceIds!==null)return meme;
  // A present singular field wins; do not hide an invalid or conflicting ID.
  if(meme.sourceId!==undefined)return {...meme,sourceIds:meme.sourceId};
  if(!Array.isArray(meme.evidence)||!meme.evidence.length)return meme;
  const ids=meme.evidence.map(e=>e&&typeof e==='object'&&!Array.isArray(e)?(e as Record<string,unknown>).sourceId:undefined);
  if(!ids.every(id=>typeof id==='string'&&allowed.includes(id)))return meme;
  return {...meme,sourceIds:[...new Set(ids)]};
 })};
}
/** Only unambiguous format normalization; required decisions and source/image IDs are still validated. */
export function normalizeStructured(value:unknown,schema:JSONSchema):unknown{
 if(schema.type==='boolean'&&(value==='true'||value==='false'))return value==='true';
 if(schema.type==='array'){
  const items=schema.items as JSONSchema|undefined;
  const references=referenceArray(value,items);
  const array=typeof references==='string'&&items?.type==='string'?[references]:references;
  return Array.isArray(array)?array.map(item=>normalizeStructured(item,items??{})):array;
 }
 if(schema.type==='object'&&value&&typeof value==='object'&&!Array.isArray(value)){
  const properties=(schema.properties??{}) as Record<string,JSONSchema>;const required=(schema.required??[]) as string[];
  return Object.fromEntries(Object.entries(value).flatMap(([key,item])=>{
   const spec=properties[key];
   if(spec&&!required.includes(key)&&(item===null||typeof item==='object'&&item!==null&&!Array.isArray(item)&&Object.keys(item).length===0))return [];
   return [[key,spec?normalizeStructured(item,spec):item]];
  }));
 }
 return value;
}
export function validationIssues(error:z.ZodError,value?:unknown){return error.issues.slice(0,12).map(issue=>{
 const rule=issue.code==='custom'?issue.params?.rule:undefined;
 const code=typeof rule==='string'&&['image_source_mismatch','image_name_mismatch','image_pair_missing','duplicate_meme','evidence_quote_mismatch'].includes(rule)?rule:issue.code;
 let input=value;for(const key of issue.path){input=input&&typeof input==='object'?Object.getOwnPropertyDescriptor(input,key)?.value:undefined;}
 const received=issue.code==='invalid_type'&&['sourceIds','imageIds'].includes(String(issue.path.at(-1)))?{received:input===undefined?'missing':input===null?'null':Array.isArray(input)?'array':typeof input}:{};
 return {code,...received,path:issue.path.map(part=>typeof part==='number'?part:typeof part==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(part)?part:'[field]').join('.')};
});}
export function structuredTask(schema:JSONSchema):string{
 const keys=Object.keys((schema.properties??{}) as object);
 return keys.includes('isMeme')?'image_analysis':keys.includes('memes')?'research':keys.includes('queries')?'queries':keys.includes('allowed')?'moderation':keys.includes('grounded')?'fact_check':'structured';
}
export async function runStructured<T>(schema:z.ZodType<T>,request:(repair?:{previous:unknown;issues:{code:string;path:string}[]},attempt?:number)=>Promise<{value:unknown;finishReason?:string}>):Promise<T>{
 const spec=z.toJSONSchema(schema) as JSONSchema;const task=structuredTask(spec);
 let repair:Parameters<typeof request>[0];let lastReason='json_syntax';let lastIssues:{code:string;path:string}[]=[];
 for(let attempt=0;attempt<2;attempt++){
  const reply=await request(repair,attempt);
  if(reply.finishReason==='blacklist')throw new Error('Structured output blocked by provider');
  lastReason='json_syntax';
  let issues:{code:string;path:string}[]=[];
  try{
   if(reply.finishReason==='length'){lastReason='truncated';throw new Error('Truncated');}
   const decoded=parseStructured(reply.value);
   const value=normalizeStructured(task==='research'?explicitResearchReferences(decoded,spec):decoded,spec);const parsed=schema.safeParse(value);
   if(parsed.success)return parsed.data;
   issues=validationIssues(parsed.error,value);lastReason='schema';
  }catch{if(lastReason!=='truncated')lastReason='json_syntax';}
  if(!issues.length)issues=[{code:lastReason,path:''}];
  lastIssues=issues;
  console.warn('Structured reply rejected',{task,attempt:attempt+1,reason:lastReason,issues,finishReason:reply.finishReason??'unknown'});
  // Repair the exact failed result, not an unrelated repeat of the original prompt.
  repair={previous:typeof reply.value==='string'?reply.value.slice(0,14000):JSON.stringify(reply.value).slice(0,14000),issues};
 }
 const {ServiceError}=await import('./errors.js');
 throw new ServiceError(`GIGA_INVALID_JSON_${task.toUpperCase()}`,`Не удалось разобрать ответ Гигачата на этапе «${({image_analysis:'чтение изображения',research:'исследование мемов',queries:'поисковые запросы',moderation:'модерация',fact_check:'проверка фактов'} as Record<string,string>)[task]??'структурированные данные'}». Проверка фактов и картинок сохранена.`,{task,reason:lastReason,issues:lastIssues});
}
