import {it,expect,vi,beforeEach} from 'vitest';
vi.mock('../src/gigachat.js',()=>({gigaJSON:vi.fn(),gigaText:vi.fn()}));
vi.mock('../src/sources.js',()=>({RECENCY_DAYS:30,searchNews:vi.fn(),searchWikimedia:vi.fn(),fetchPublic:vi.fn(),downloadImage:vi.fn()}));
import {gigaJSON} from '../src/gigachat.js';
import {searchNews,searchWikimedia} from '../src/sources.js';
import {research,findImages} from '../src/agents.js';
import type {Research,ImageAsset} from '../src/types.js';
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
