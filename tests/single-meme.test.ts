import {it,expect,vi,beforeEach} from 'vitest';
vi.mock('../src/gigachat.js',()=>({gigaJSON:vi.fn(),gigaText:vi.fn()}));
vi.mock('../src/sources.js',()=>({RECENCY_DAYS:30,searchNews:vi.fn(),searchWikimedia:vi.fn(),fetchPublic:vi.fn(),downloadImage:vi.fn()}));
import {gigaJSON} from '../src/gigachat.js';
import {searchNews,searchWikimedia} from '../src/sources.js';
import {research,findImages,finishResearch} from '../src/agents.js';
import type {Research,ImageAsset} from '../src/types.js';
import {exclusionsFrom} from '../src/novelty.js';
const meme={name:'Котенок-рыцарь',summary:'Котенок в рыцарском образе.',usage:'Шутливая реакция на вызов.',joke:'Маленький котенок ведет себя как грозный воин.',imageKeywords:['kitten knight meme','kitten','cat'],sourceIds:['s1'],imageIds:['s1-img1','s1-img2'],evidence:[{sourceId:'s1',quote:'Котенок-рыцарь стал мемом'}]};
const source:import('../src/types.js').Source={id:'s1',title:'Котенок-рыцарь стал мемом',excerpt:'В обзоре рассказали о котенке-рыцаре и его образе.',url:'https://example.org/meme',publishedAt:'2026-11-28T00:00:00Z',accessedAt:'2026-11-28T12:00:00Z'};
const facts:Research={topic:'котенок-рыцарь',checkedAt:'2026-11-28',memes:[{...meme,origin:'Не подтверждено'}],sources:[source]};
const images:ImageAsset[]=['cat-one','cat-two'].map(name=>({url:`https://upload.wikimedia.org/${name}.jpg`,sourceUrl:`https://commons.wikimedia.org/wiki/${name}`,title:name,author:'A',license:'CC BY 2.0',contextual:true}));
source.images=images.map((image,i)=>({id:`s1-img${i+1}`,url:image.url,title:image.title,context:meme.name+': '+meme.summary,sourceUrl:image.sourceUrl,author:image.author,license:image.license}));
beforeEach(()=>vi.resetAllMocks());
it('accepts one confirmed named meme from one substantive source',async()=>{
 vi.mocked(searchNews).mockResolvedValue([source]);vi.mocked(gigaJSON).mockResolvedValueOnce({queries:['котенок рыцарь мем','кот с мечом мем','kitten knight meme']}).mockResolvedValueOnce({memes:[meme]});
 const result=await research('котенок-рыцарь');expect(result.memes).toHaveLength(1);expect(result.sources).toHaveLength(1);
});
it('returns two images bound to the named meme without a generic Wikimedia search',async()=>{
 vi.mocked(gigaJSON).mockResolvedValue({allowed:true});
 const result=await findImages(facts);expect(result).toHaveLength(2);expect(result.every(i=>i.contextual===false&&i.memeName===meme.name)).toBe(true);expect(searchWikimedia).not.toHaveBeenCalled();
});
it('rejects unbound legacy illustrations instead of substituting a topical diagram',async()=>{
 vi.mocked(searchWikimedia).mockResolvedValue(images);vi.mocked(gigaJSON).mockResolvedValue({allowed:true});
 const old=structuredClone(facts);old.memes[0].imageIds=undefined;
 await expect(findImages(old)).rejects.toMatchObject({code:'IMAGE_MATCH_NOT_FOUND'});expect(searchWikimedia).not.toHaveBeenCalled();
});
it('rejects an invented source image ID even if unrelated images are available',async()=>{
 vi.mocked(gigaJSON).mockResolvedValue({allowed:true});const bad=structuredClone(facts);bad.memes[0].imageIds=['invented-1','invented-2'];
 await expect(findImages(bad)).rejects.toMatchObject({code:'IMAGE_MATCH_NOT_FOUND'});
});
it('restores legacy image references from saved matching contexts and prefers an alternative',async()=>{
 const saved=structuredClone(facts);delete saved.memes[0].imageIds;
 saved.sources[0]!.images!.push({...saved.sources[0]!.images![0]!,id:'s1-img3',url:'https://images.example/new-variant.png'});
 vi.mocked(gigaJSON).mockResolvedValue({allowed:true});
 const result=await findImages(saved,{previousImages:images});
 expect(result[0]!.url).toBe('https://images.example/new-variant.png');expect(result).toHaveLength(2);
 expect(saved.memes[0]).toMatchObject({name:facts.memes[0].name,summary:facts.memes[0].summary,origin:facts.memes[0].origin,usage:facts.memes[0].usage});
 expect(searchNews).not.toHaveBeenCalled();expect(searchWikimedia).not.toHaveBeenCalled();
 // This call moderates only the selected image labels, not full publication bodies.
 expect(gigaJSON).toHaveBeenCalledTimes(1);expect(vi.mocked(gigaJSON).mock.calls[0]![1]).toEqual({content:result.map(i=>({title:i.title,meme:i.memeName}))});
});
it('does not pretend to replace images if the saved source offers no alternatives',async()=>{
 await expect(findImages(structuredClone(facts),{previousImages:images})).rejects.toMatchObject({code:'EDIT_IMAGES_UNCHANGED'});
 expect(gigaJSON).not.toHaveBeenCalled();expect(searchNews).not.toHaveBeenCalled();
});
it('leaves legacy facts unchanged when no image evidence was saved instead of restarting research',async()=>{
 const saved=structuredClone(facts);delete saved.memes[0].imageIds;delete saved.sources[0]!.images;
 const before=structuredClone(saved);
 await expect(findImages(saved,{previousImages:images})).rejects.toMatchObject({code:'EDIT_IMAGE_EVIDENCE_MISSING'});
 expect(saved.memes[0]).toMatchObject({name:before.memes[0].name,summary:before.memes[0].summary});
 expect(gigaJSON).not.toHaveBeenCalled();expect(searchNews).not.toHaveBeenCalled();expect(searchWikimedia).not.toHaveBeenCalled();
});
it('does not ask the model to explain old memes when no unseen images remain',async()=>{
 vi.mocked(searchNews).mockResolvedValue([source]);vi.mocked(gigaJSON).mockResolvedValueOnce({queries:['коты мемы','кот мем','cat memes']});
 await expect(research(facts.topic,exclusionsFrom(facts,images))).rejects.toMatchObject({code:'RESEARCH_NO_NEW_MEMES'});
 expect(gigaJSON).toHaveBeenCalledTimes(1);
});
it('passes only unseen image IDs to the researcher while reusing a multi-meme article',async()=>{
 const next=structuredClone(source);next.excerpt+=' Грустный кот стал мемом.';
 const freshImages=next.images!.map((i,index)=>({...i,id:`s1-new${index}`,title:'Грустный кот',context:'Грустный кот стал мемом.',url:`https://images.example/new-${index}.png`,sourceUrl:next.url}));
 next.images!.push(...freshImages);
 const freshMeme={...meme,name:'Грустный кот',summary:'Кот грустит в обычной ситуации.',imageIds:freshImages.map(i=>i.id),evidence:[{sourceId:'s1',quote:'Грустный кот стал мемом.'}]};
 vi.mocked(searchNews).mockResolvedValue([next]);vi.mocked(gigaJSON).mockResolvedValueOnce({queries:['коты мемы','кот мем','cat memes']}).mockResolvedValueOnce({memes:[freshMeme]});
 const result=await research(facts.topic,exclusionsFrom(facts,images));
 expect(result.memes[0].name).toBe('Грустный кот');
 const call=vi.mocked(gigaJSON).mock.calls[1]!;
 expect(call[0]).toContain('ДРУГИЕ мемы/форматы');expect(call[1]).toMatchObject({topic:facts.topic,alreadyShown:[meme.name]});
 expect((call[1] as {sources:typeof next[]}).sources[0]!.images!.map(i=>i.id)).toEqual(freshImages.map(i=>i.id));
});

it('records an empty selection as an evidence decision with actual candidate counts, not a JSON failure',async()=>{
 const prepared={topic:'поиск работы',checkedAt:'2026-11-30',sources:[source]};
 vi.mocked(gigaJSON).mockResolvedValue({memes:[],selectionReason:'no_relevant_memes'});
 await expect(finishResearch(prepared)).rejects.toMatchObject({code:'RESEARCH_INSUFFICIENT_EVIDENCE',diagnostics:{task:'research',reason:'no_relevant_memes',issues:[],selection:{sources:1,candidates:2,eligible:2,accepted:0,rejected:0,unavailable:0,pending:0}}});
});
it('records rejected and unavailable candidates separately when the remaining images are insufficiently described',async()=>{
 const s=structuredClone(source);s.images!.push({...s.images![0]!,id:'rejected',needsVisualAnalysis:true,visualReview:'rejected'},{...s.images![0]!,id:'unavailable',needsVisualAnalysis:true,visualReview:'unavailable'});
 vi.mocked(gigaJSON).mockResolvedValue({memes:[]});
 await expect(finishResearch({topic:'поиск работы',checkedAt:'2026-11-30',sources:[s]})).rejects.toMatchObject({diagnostics:{reason:'no_pair_selected',selection:{candidates:4,eligible:2,rejected:1,unavailable:1}}});
});
