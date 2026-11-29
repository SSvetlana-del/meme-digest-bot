import {it,expect} from 'vitest';
import {exclusionsFrom,filterPreviouslyShown,assertNovelResearch} from '../src/novelty.js';
import type {Research} from '../src/types.js';
function facts():Research{
 const names=['PHP vs Banana','Python Private Methods'];
 return {topic:'программирование',checkedAt:'2026-11-29',memes:names.map((name,i)=>({name,summary:'Объяснение',usage:'Реакция',origin:'Не подтверждено',imageKeywords:[],sourceIds:['s1'],imageIds:[`img${i}`]})) as unknown as Research['memes'],sources:[{id:'s1',title:'Подборка',excerpt:'Текст',url:'https://publisher.example/digest',publishedAt:'2026-11-28',accessedAt:'2026-11-29',images:names.map((name,i)=>({id:`img${i}`,title:name,context:name+' — конкретная сцена.',url:`https://cdn.example/${i}.png`,sourceUrl:`https://author.example/comic-${i}`,author:'A',license:'CC BY 4.0'}))}]};
}
it('excludes old names, resized URLs and aliases linked to the same original comic',()=>{
 const old=facts(),exclude=exclusionsFrom(old);
 const candidates=structuredClone(old.sources);candidates[0]!.images!.push(
  {id:'alias',title:'Другое имя',context:'Новая подпись',url:'https://cdn.example/0.png?width=1600',sourceUrl:'https://publisher.example/digest',author:'A',license:'CC BY 4.0'},
  {id:'alias2',title:'Переведённое имя',context:'Новая подпись',url:'https://cdn.example/alias.png',sourceUrl:'https://author.example/comic-1',author:'A',license:'CC BY 4.0'},
  {id:'new',title:'npm install',context:'npm install — волна зависимостей.',url:'https://cdn.example/new.png',sourceUrl:'https://publisher.example/digest',author:'A',license:'CC BY 4.0'});
 expect(filterPreviouslyShown(candidates,exclude)[0]!.images!.map(i=>i.id)).toEqual(['new']);
 expect(candidates[0]!.images).toHaveLength(5); // filtering must not modify the persisted original
 expect(exclude.imageSourceUrls).not.toContain(old.sources[0]!.url);
});
it('blocks a repeat even if a model returns valid IDs and renamed descriptions',()=>{
 const old=facts(),exclude=exclusionsFrom(old),same=structuredClone(old);
 expect(()=>assertNovelResearch(same,exclude)).toThrow();
 same.memes.forEach((m,i)=>{m.name=`Переименованный мем ${i}`;same.sources[0]!.images![i]!.title=m.name;same.sources[0]!.images![i]!.context=m.name+' — новая подпись.';});
 expect(()=>assertNovelResearch(same,exclude)).toThrow();
 same.sources[0]!.images!.forEach((image,i)=>{image.url=`https://cdn.example/new-${i}.png`;image.sourceUrl=`https://author.example/new-${i}`;});
 expect(()=>assertNovelResearch(same,exclude)).not.toThrow();
});
