import {it,expect,vi} from 'vitest';
import {refreshSavedImageCandidates} from '../src/image-edits.js';
import {restoreSavedImageEvidence,hasImageEvidence} from '../src/image-binding.js';
import type {Research} from '../src/types.js';
function draft():Research{return {topic:'языки программирования',checkedAt:'2026-11-28',memes:[{name:'PHP vs Banana',summary:'Сравнение языка с бананом.',origin:'Не подтверждено',usage:'Шутка о выборе языка.',imageKeywords:[],sourceIds:['s1']},{name:'Python Private Methods',summary:'Закрытая дверь и ключ под ковриком.',origin:'Не подтверждено',usage:'Шутка о приватности методов.',imageKeywords:[],sourceIds:['s1']}],sources:[{id:'s1',url:'https://publisher.example/saved-article',title:'Сохранённая статья',excerpt:'Прежний проверенный текст',publishedAt:'2026-11-27',accessedAt:'2026-11-28'}]};}
it('recovers exact legacy meme images from the saved article without changing facts or article text',async()=>{
 const facts=draft(),before=structuredClone(facts);
 const html='<article><figure><img src="https://cdn.example/php.png" alt="PHP vs Banana"><figcaption>PHP vs Banana — сравнение языка и банана.</figcaption></figure><figure><img src="https://cdn.example/python.png" alt="Python Private Methods"><figcaption>Python Private Methods — дверь с ключом под ковриком.</figcaption></figure><figure><img src="https://cdn.example/diagram.png" alt="Случайная диаграмма"><figcaption>Другой материал.</figcaption></figure></article>';
 const fetcher=vi.fn().mockResolvedValue({bytes:Buffer.from(html),type:'text/html',url:facts.sources[0]!.url});
 await refreshSavedImageCandidates(facts,fetcher);restoreSavedImageEvidence(facts);
 expect(fetcher).toHaveBeenCalledExactlyOnceWith(before.sources[0]!.url,1_500_000,8_000);
 expect(hasImageEvidence(facts)).toBe(true);expect(facts.sources[0]!.images).toHaveLength(2);
 expect(facts.sources[0]).toMatchObject(before.sources[0]!);
 expect(facts.memes.map(({imageIds,...m})=>m)).toEqual(before.memes);
 expect(facts.sources[0]!.images!.map(image=>image.id)).toEqual(['s1-edit-img1','s1-edit-img2']);
});
it('preserves existing evidence and never fetches uncited sources during a publisher outage',async()=>{
 const facts=draft();facts.sources.push({...facts.sources[0]!,id:'unused',url:'https://other.example/uncited'});
 facts.sources[0]!.images=[{id:'existing',title:'PHP vs Banana',context:'PHP vs Banana — сравнение',url:'https://cdn.example/old.png',sourceUrl:facts.sources[0]!.url,author:'A',license:'CC BY 4.0'}];
 const before=structuredClone(facts),fetcher=vi.fn().mockRejectedValue(new Error('publisher timeout'));
 await refreshSavedImageCandidates(facts,fetcher);expect(facts).toEqual(before);expect(fetcher).toHaveBeenCalledTimes(1);
});
