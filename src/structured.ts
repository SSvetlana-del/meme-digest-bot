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
/** Only unambiguous format normalization; required decisions and source/image IDs are still validated. */
export function normalizeStructured(value:unknown,schema:JSONSchema):unknown{
 if(schema.type==='boolean'&&(value==='true'||value==='false'))return value==='true';
 if(schema.type==='array'){
  const items=schema.items as JSONSchema|undefined;
  const array=typeof value==='string'&&items?.type==='string'?[value]:value;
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
export function validationIssues(error:z.ZodError){return error.issues.slice(0,12).map(issue=>{
 const rule=issue.code==='custom'?issue.params?.rule:undefined;
 const code=typeof rule==='string'&&['image_source_mismatch','image_name_mismatch','image_pair_missing','duplicate_meme'].includes(rule)?rule:issue.code;
 return {code,path:issue.path.map(part=>typeof part==='number'?part:typeof part==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(part)?part:'[field]').join('.')};
});}
export function structuredTask(schema:JSONSchema):string{
 const keys=Object.keys((schema.properties??{}) as object);
 return keys.includes('isMeme')&&keys.includes('visibleText')?'image_analysis':keys.includes('memes')?'research':keys.includes('queries')?'queries':keys.includes('allowed')?'moderation':keys.includes('grounded')?'fact_check':'structured';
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
   const value=normalizeStructured(parseStructured(reply.value),spec);const parsed=schema.safeParse(value);
   if(parsed.success)return parsed.data;
   issues=validationIssues(parsed.error);lastReason='schema';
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
