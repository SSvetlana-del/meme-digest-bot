import {it,expect,vi,beforeEach} from 'vitest';
vi.mock('../src/gigachat.js',()=>({gigaJSON:vi.fn(),gigaText:vi.fn()}));
vi.mock('../src/sources.js',()=>({RECENCY_DAYS:30,searchNews:vi.fn(),searchWikimedia:vi.fn(),downloadImage:vi.fn()}));
import {gigaJSON} from '../src/gigachat.js';
import {searchNews,searchWikimedia} from '../src/sources.js';
import {research,findImages} from '../src/agents.js';
import type {Research,ImageAsset} from '../src/types.js';
const meme={name:'Котенок-рыцарь',summary:'Котенок в рыцарском образе.',usage:'Шутливая реакция на вызов.',joke:'Маленький котенок ведет себя как грозный воин.',imageKeywords:['kitten knight meme','kitten','cat'],sourceIds:['s1'],evidence:[{sourceId:'s1',quote:'Котенок-рыцарь стал мемом'}]};
const source={id:'s1',title:'Котенок-рыцарь стал мемом',excerpt:'В обзоре рассказали о котенке-рыцаре и его образе.',url:'https://example.org/meme',publishedAt:'2026-11-28T00:00:00Z',accessedAt:'2026-11-28T12:00:00Z'};
const facts:Research={topic:'котенок-рыцарь',checkedAt:'2026-11-28',memes:[{...meme,origin:'Не подтверждено'}],sources:[source]};
const images:ImageAsset[]=['cat-one','cat-two'].map(name=>({url:`https://upload.wikimedia.org/${name}.jpg`,sourceUrl:`https://commons.wikimedia.org/wiki/${name}`,title:name,author:'A',license:'CC BY 2.0',contextual:true}));
beforeEach(()=>vi.resetAllMocks());
it('accepts one confirmed named meme from one substantive source',async()=>{
 vi.mocked(searchNews).mockResolvedValue([source]);vi.mocked(gigaJSON).mockResolvedValueOnce({queries:['котенок рыцарь мем','кот с мечом мем','kitten knight meme']}).mockResolvedValueOnce({memes:[meme]});
 const result=await research('котенок-рыцарь');expect(result.memes).toHaveLength(1);expect(result.sources).toHaveLength(1);
});
it('still returns exactly two distinct images for a single meme without fetching the same query twice',async()=>{
 vi.mocked(searchWikimedia).mockResolvedValue(images);vi.mocked(gigaJSON).mockResolvedValue({allowed:true});
 const result=await findImages(facts);expect(result).toHaveLength(2);expect(result[0]?.url).not.toBe(result[1]?.url);expect(searchWikimedia).toHaveBeenCalledTimes(1);
});
it('tries broader thematic illustration queries when a slang meme name has no matches',async()=>{
 vi.mocked(searchWikimedia).mockImplementation(async query=>query==='cat'?images:[]);vi.mocked(gigaJSON).mockResolvedValue({allowed:true});
 const result=await findImages(facts);expect(result).toHaveLength(2);expect(result.every(x=>x.contextual)).toBe(true);
});

it('does not replace a meme illustration with an unrelated programmer portrait',async()=>{
 vi.mocked(searchWikimedia).mockResolvedValue([{...images[0]!,title:'Unrelated person (computer programmer).png'},...images]);vi.mocked(gigaJSON).mockResolvedValue({allowed:true});
 const result=await findImages(facts);expect(result.map(x=>x.title)).not.toContain('Unrelated person (computer programmer).png');expect(result).toHaveLength(2);
});
