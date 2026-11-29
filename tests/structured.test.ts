import {it,expect,vi} from 'vitest';
import {z} from 'zod';
import {parseStructured,normalizeStructured,functionSchema,runStructured} from '../src/structured.js';
import {researchContext} from '../src/research-context.js';
import type {Source} from '../src/types.js';
it.each(['```json\n{"allowed":true}\n```','Вот результат: {"allowed":true}\nГотово.','{"allowed":true,}'])('reads a single structured answer despite harmless formatting: %s',text=>{
 expect(parseStructured(text)).toEqual({allowed:true});
});
it('preserves quotation content and newlines instead of guessing missing facts',()=>{
 expect(parseStructured('{"quote":"Строка один\nСтрока два", "imageIds":["s1-img1",],}')).toEqual({quote:'Строка один\nСтрока два',imageIds:['s1-img1']});
 expect(()=>parseStructured('{"allowed":true} {"allowed":false}')).toThrow();
 expect(()=>parseStructured('{"quote":"Неэкранированные "кавычки""}')).toThrow();
});
it('normalizes explicit false as false, removes absent optional null, never treats null or missing as permission',()=>{
 const schema={type:'object',properties:{allowed:{type:'boolean'},originEvidence:{type:'object'},imageIds:{type:'array',items:{type:'string'}}},required:['allowed','imageIds']};
 expect(normalizeStructured({allowed:'false',originEvidence:null,imageIds:'s1-img1'},schema)).toEqual({allowed:false,imageIds:['s1-img1']});
 expect(normalizeStructured({allowed:null,imageIds:[]},schema)).toMatchObject({allowed:null});
});
it('passes exact failed output and validation paths to bounded repair, retaining checks',async()=>{
 const request=vi.fn().mockResolvedValueOnce({value:{allowed:'maybe'},finishReason:'function_call'}).mockResolvedValueOnce({value:{allowed:false},finishReason:'function_call'});
 expect(await runStructured(z.object({allowed:z.boolean()}),request)).toEqual({allowed:false});
 expect(request.mock.calls[1]![0]).toMatchObject({previous:expect.stringContaining('maybe'),issues:[{path:'allowed',code:'invalid_type'}]});
});
it('does not publish truncated or invalid decisions and bounds retries',async()=>{
 const request=vi.fn().mockResolvedValue({value:'{"allowed":',finishReason:'length'});
 await expect(runStructured(z.object({allowed:z.boolean()}),request)).rejects.toMatchObject({code:'GIGA_INVALID_JSON_MODERATION'});expect(request).toHaveBeenCalledTimes(2);
});
it('does not weaken image ID enums during repair',async()=>{
 const schema=z.object({imageIds:z.array(z.enum(['s1-img1','s1-img2'])).length(2)});
 const request=vi.fn().mockResolvedValue({value:{imageIds:['invented','invented2']}});
 await expect(runStructured(schema,request)).rejects.toThrow();expect(request).toHaveBeenCalledTimes(2);
 const portable=functionSchema(z.toJSONSchema(schema));expect((portable.properties as Record<string,{items:{enum:string[]}}>).imageIds!.items.enum).toEqual(['s1-img1','s1-img2']);
});
it('retains only safe field paths and issue codes for owner diagnostics, never model values',async()=>{
 const request=vi.fn().mockResolvedValue({value:{memes:[{summary:'SECRET'}]}});
 const schema=z.object({memes:z.array(z.object({summary:z.string().min(20)}))});
 try{await runStructured(schema,request);throw new Error('Expected rejection');}
 catch(error){
  expect(error).toMatchObject({code:'GIGA_INVALID_JSON_RESEARCH',diagnostics:{task:'research',reason:'schema',issues:[{path:'memes.0.summary',code:'too_small'}]}});
  expect(JSON.stringify(error)).not.toContain('SECRET');
 }
});
it('bounds research context without rewriting source or image identifiers and URLs',()=>{
 const sources:Source[]=Array.from({length:6},(_,s)=>({id:`s${s}`,title:'Статья',url:`https://example.org/${s}`,publishedAt:'2026-11-28',accessedAt:'2026-11-28',excerpt:'текст '.repeat(5000),images:Array.from({length:16},(_,i)=>({id:`s${s}-img${i}`,title:'Название',url:`https://example.org/${s}/${i}.png`,sourceUrl:`https://example.org/${s}`,author:'Автор',license:'Не указана',context:'контекст '.repeat(1000)}))}));
 const packed=researchContext(sources);expect(JSON.stringify(packed).length).toBeLessThanOrEqual(32000);expect(packed.flatMap(s=>s.images??[]).length).toBeLessThanOrEqual(16);expect(packed[0]!.images![0]!.id).toBe('s0-img0');expect(packed[0]!.images![0]!.url).toBe(sources[0]!.images![0]!.url);expect(sources[0]!.excerpt.length).toBeGreaterThan(4000);
});
