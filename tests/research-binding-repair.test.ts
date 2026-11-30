import {it,expect,vi} from 'vitest';
import {researchResponseSchema} from '../src/agents.js';
import {runStructured,validationIssues} from '../src/structured.js';
import {selectBoundImages,imagesBoundToFacts} from '../src/image-binding.js';
import type {Source,Research} from '../src/types.js';
const names=['PHP vs Banana','Python Private Methods'];
const sources:Source[]=names.map((name,i)=>({id:`s${i}`,title:name,excerpt:name+' — описание конкретного комикса.',url:`https://author.example/${i}`,publishedAt:'2026-11-29',accessedAt:'2026-11-29',images:[{id:`i${i}`,url:`https://cdn.example/${i}.png`,sourceUrl:`https://author.example/${i}`,title:name,context:name+' — описание конкретного комикса.',author:'A',license:'CC BY 4.0'}]}));
const memes=names.map((name,i)=>({name,summary:'Описание сцены конкретного комикса.',joke:'Комический контраст персонажей.',usage:'Ответ на знакомую ситуацию.',imageKeywords:[],sourceIds:[`s${i}`],imageIds:[`i${i}`],evidence:[{sourceId:`s${i}`,quote:name+' — описание конкретного комикса.'}]}));
it('repairs a translated/invented name within the existing bounded model loop, preserving exact source images',async()=>{
 const wrong=structuredClone(memes);wrong[0]!.name='Банан против PHP';
 const request=vi.fn().mockResolvedValueOnce({value:{memes:wrong}}).mockResolvedValueOnce({value:{memes}});
 const result=await runStructured(researchResponseSchema(sources),request);
 expect(result.memes[0]!.name).toBe(names[0]);expect(request).toHaveBeenCalledTimes(2);
 expect(request.mock.calls[1]![0]).toMatchObject({issues:[{code:'image_name_mismatch',path:'memes.0.name'}]});
});
it('rejects a wrong source/image combination instead of accepting an unrelated image',()=>{
 const wrong=structuredClone(memes);wrong[0]!.imageIds=['i1'];
 const result=researchResponseSchema(sources).safeParse({memes:wrong});expect(result.success).toBe(false);
 if(!result.success)expect(validationIssues(result.error)).toContainEqual({code:'image_source_mismatch',path:'memes.0.imageIds.0'});
});
it('rejects an incomplete pair after one repair and exposes a useful safe diagnostic',async()=>{
 const request=vi.fn().mockResolvedValue({value:{memes:[memes[0]]}});
 await expect(runStructured(researchResponseSchema(sources),request)).rejects.toMatchObject({code:'GIGA_INVALID_JSON_RESEARCH',diagnostics:{issues:[{code:'image_pair_missing',path:'memes'}]}});expect(request).toHaveBeenCalledTimes(2);
});
it('finds a valid distinct pair when greedily picking the first image would block the second meme',()=>{
 const first=structuredClone(sources[0]!),second=structuredClone(sources[1]!);
 first.images!.push({...second.images![0]!,id:'alternative',title:names[0]!,context:names[0]!});
 const a=first.images![0]!;a.context=names.join(' и ');
 const facts:Research={topic:'IT',checkedAt:'2026-11-29',sources:[first],memes:[{...memes[0]!,origin:'Не подтверждено',sourceIds:['s0'],imageIds:['i0','alternative']},{...memes[1]!,origin:'Не подтверждено',sourceIds:['s0'],imageIds:['i0']}]};
 const selected=selectBoundImages(facts);expect(selected.map(i=>i.sourceImageId)).toEqual(['alternative','i0']);expect(imagesBoundToFacts(facts,selected)).toBe(true);
});
it('repairs a paraphrased evidence quote instead of reporting missing research',async()=>{
 const wrong=structuredClone(memes);wrong[0]!.evidence[0]!.quote='Таких слов в публикации вообще не было.';
 const request=vi.fn().mockResolvedValueOnce({value:{memes:wrong}}).mockResolvedValueOnce({value:{memes}});
 await expect(runStructured(researchResponseSchema(sources),request)).resolves.toMatchObject({memes});
 expect(request.mock.calls[1]![0]).toMatchObject({issues:[{code:'evidence_quote_mismatch',path:'memes.0.evidence.0.quote'}]});
});
