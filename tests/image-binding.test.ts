import {it,expect} from 'vitest';
import {hasImageEvidence,imagesBoundToFacts} from '../src/image-binding.js';
import {sourceMessages} from '../src/presentation.js';
import type {Job} from '../src/job.js';
import {cleanEditorialText} from '../src/agents.js';
import type {Research,ImageAsset} from '../src/types.js';
const names=['PHP vs Banana','Python Private Methods'];
const facts:Research={topic:'мемы про айтишников',checkedAt:'2026-11-28',sources:names.map((name,i)=>({id:`s${i}`,title:name,url:`https://author.example/${i}`,publishedAt:'2026-11-28',accessedAt:'2026-11-28',excerpt:name,images:[{id:`i${i}`,title:name,context:name+' — описание именно этого комикса.',url:`https://author.example/${i}.png`,sourceUrl:`https://author.example/${i}`,author:'Daniel Stori',license:'CC BY-NC-SA 4.0'}]})),memes:names.map((name,i)=>({name,summary:'Описание комикса',usage:'Ироничная реакция',origin:'Не подтверждено',imageKeywords:[],sourceIds:[`s${i}`],imageIds:[`i${i}`]})) as unknown as Research['memes']};
const assets:ImageAsset[]=names.map((name,i)=>({url:`https://author.example/${i}.png`,sourceUrl:`https://author.example/${i}`,title:name,author:'Daniel Stori',license:'CC BY-NC-SA 4.0',contextual:false,memeName:name,sourceImageId:`i${i}`}));
it('accepts actual linked comic images in the same order as their explanations',()=>{
 expect(hasImageEvidence(facts)).toBe(true);expect(imagesBoundToFacts(facts,assets)).toBe(true);
});
it('rejects swapped comic pictures even when both are from the same author',()=>{
 expect(imagesBoundToFacts(facts,[assets[1]!,assets[0]!])).toBe(false);
});
it('does not trust a model that assigns a Python image ID to the banana explanation',()=>{
 const wrong=structuredClone(facts);wrong.memes[0].imageIds=['i1'];wrong.memes[0].sourceIds=['s1'];
 expect(hasImageEvidence(wrong)).toBe(false);expect(imagesBoundToFacts(wrong,assets)).toBe(false);
});
it('does not reuse legacy unrelated illustrations during edits or delivery',()=>{
 expect(imagesBoundToFacts(facts,assets.map(a=>({...a,contextual:true})))).toBe(false);
 const old=structuredClone(facts);old.sources.forEach(s=>delete s.images);expect(hasImageEvidence(old)).toBe(false);
});
it('removes literal markdown and mechanical labels without damaging hashtags or Python underscores',()=>{
 const raw='## PHP vs Banana\n\n**Что происходит:**\nБанан сравнивают с PHP.\n\n**В чём шутка:**\nКритерии намеренно абсурдны.\n\nМетод __private остаётся в примере.\n#PHP #Мемы #IT';
 const result=cleanEditorialText(raw);expect(result).not.toContain('##');expect(result).not.toContain('**');expect(result).not.toContain('Что происходит:');expect(result).toContain('__private');expect(result).toContain('#PHP #Мемы #IT');
});

it('labels sources of legacy posts honestly until the images have been repaired',()=>{
 const job={research:facts,images:assets.map(a=>({...a,contextual:true}))} as Job;
 expect(sourceMessages(job).join(' ')).toContain('старом посте');
 expect(sourceMessages(job).join(' ')).not.toContain('Изображения взяты из материалов о соответствующих мемах');
});
