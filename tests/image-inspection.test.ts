import {beforeEach,it,expect,vi} from 'vitest';
vi.mock('../src/gigachat.js',()=>({gigaImageJSON:vi.fn()}));
vi.mock('../src/sources.js',()=>({fetchPublic:vi.fn()}));
import {gigaImageJSON} from '../src/gigachat.js';
import {fetchPublic} from '../src/sources.js';
import {inspectSourceImage} from '../src/image-inspection.js';
import type {SourceImage} from '../src/types.js';
const image:SourceImage={id:'s1-img1',url:'https://cdn.example/job.jpg',sourceUrl:'https://publisher.example/jobs',title:'Мем из подборки №1',context:'Мем из подборки №1',author:'Не указан',license:'Не указана',needsVisualAnalysis:true};
const result={allowed:true,isMeme:true,relevant:true,name:'Ожидание ответа HR',description:'Кандидат долго ждёт ответа на своё резюме.',visibleText:'Мы вам перезвоним'};
beforeEach(()=>{vi.resetAllMocks();vi.mocked(fetchPublic).mockResolvedValue({bytes:new Uint8Array([1,2]),type:'image/jpeg',url:image.url});vi.mocked(gigaImageJSON).mockResolvedValue(result);});
it('reads actual downloaded bytes and binds only visible content to the same image ID and URL',async()=>{
 const inspected=await inspectSourceImage('поиск работы',image);
 expect(inspected).toMatchObject({id:image.id,url:image.url,sourceUrl:image.sourceUrl,title:result.name,visualReview:'accepted'});
 expect(inspected?.context).toContain(result.description);expect(inspected?.context).toContain(result.visibleText);
 expect(gigaImageJSON).toHaveBeenCalledWith(expect.stringContaining('ничего не генерируй'),{topic:'поиск работы'},expect.anything(),{bytes:new Uint8Array([1,2]),contentType:'image/jpeg'});
 expect(image.title).toBe('Мем из подборки №1');
});
it.each(['allowed','isMeme','relevant'] as const)('rejects an image when %s is false',async field=>{
 vi.mocked(gigaImageJSON).mockResolvedValue({...result,[field]:false});expect(await inspectSourceImage('поиск работы',image)).toBeNull();
});
it('does not treat HTML, unsupported image files or download failures as confirmed memes',async()=>{
 vi.mocked(fetchPublic).mockResolvedValueOnce({bytes:new Uint8Array([1]),type:'text/html',url:image.url});expect(await inspectSourceImage('поиск работы',image)).toBeNull();
 vi.mocked(fetchPublic).mockRejectedValueOnce(new Error('unavailable'));expect(await inspectSourceImage('поиск работы',image)).toBeNull();expect(gigaImageJSON).not.toHaveBeenCalled();
});
