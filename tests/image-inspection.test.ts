import {beforeEach,afterEach,it,expect,vi} from 'vitest';
vi.mock('../src/gigachat.js',()=>({gigaImageJSON:vi.fn(),gigaJSON:vi.fn()}));
vi.mock('../src/sources.js',()=>({fetchPublic:vi.fn()}));
import {gigaImageJSON,gigaJSON} from '../src/gigachat.js';
vi.mock('../src/ocr.js',()=>({readImageText:vi.fn()}));
import {readImageText} from '../src/ocr.js';
import {fetchPublic} from '../src/sources.js';
import {inspectSourceImage} from '../src/image-inspection.js';
import type {SourceImage} from '../src/types.js';
const image:SourceImage={id:'s1-img1',url:'https://cdn.example/job.jpg',sourceUrl:'https://publisher.example/jobs',title:'Мем из подборки №1',context:'Мем из подборки №1',author:'Не указан',license:'Не указана',needsVisualAnalysis:true};
const result={allowed:true,isMeme:true,relevant:true,name:'Ожидание ответа HR',description:'Кандидат долго ждёт ответа на своё резюме.',visibleText:'Мы вам перезвоним'};
afterEach(()=>vi.unstubAllEnvs());
beforeEach(()=>{vi.resetAllMocks();vi.stubEnv('GIGACHAT_VISION_MODEL','GigaChat-2-Pro');vi.mocked(readImageText).mockResolvedValue({text:'Мы вам перезвоним',confidence:90});vi.mocked(gigaJSON).mockResolvedValue(result);vi.mocked(fetchPublic).mockResolvedValue({bytes:new Uint8Array([1,2]),type:'image/jpeg',url:image.url});vi.mocked(gigaImageJSON).mockResolvedValue(result);});
it('reads actual downloaded bytes and binds only visible content to the same image ID and URL',async()=>{
 const inspected=await inspectSourceImage('поиск работы',image);
 expect(inspected).toMatchObject({id:image.id,url:image.url,sourceUrl:image.sourceUrl,title:result.name,visualReview:'accepted'});
 expect(inspected?.context).toContain(result.description);expect(inspected?.context).toContain(result.visibleText);
 expect(gigaImageJSON).toHaveBeenCalledWith(expect.stringContaining('ничего не генерируй'),{topic:'поиск работы'},expect.anything(),{bytes:new Uint8Array([1,2]),contentType:'image/jpeg'},'GigaChat-2-Pro');
 expect(image.title).toBe('Мем из подборки №1');
});
it.each(['allowed','isMeme','relevant'] as const)('rejects an image when %s is false',async field=>{
 vi.mocked(gigaImageJSON).mockResolvedValue({...result,[field]:false});expect(await inspectSourceImage('поиск работы',image)).toBeNull();
});
it('does not treat HTML, unsupported image files or download failures as confirmed memes',async()=>{
 vi.mocked(fetchPublic).mockResolvedValueOnce({bytes:new Uint8Array([1]),type:'text/html',url:image.url});expect(await inspectSourceImage('поиск работы',image)).toBeNull();
 vi.mocked(fetchPublic).mockRejectedValueOnce(new Error('unavailable'));expect(await inspectSourceImage('поиск работы',image)).toBeNull();expect(gigaImageJSON).not.toHaveBeenCalled();
});

it('uses offline OCR and a text-only request by default without uploading or changing the model',async()=>{
 vi.stubEnv('GIGACHAT_VISION_MODEL','');
 const inspected=await inspectSourceImage('поиск работы',image);
 expect(readImageText).toHaveBeenCalledWith(new Uint8Array([1,2]));expect(gigaImageJSON).not.toHaveBeenCalled();
 expect(gigaJSON).toHaveBeenCalledWith(expect.stringContaining('Картинку ты не видишь'),{topic:'поиск работы',recognizedText:'Мы вам перезвоним'},expect.anything(),'image_analysis');
 expect(inspected?.context).toContain('Смысл распознанной надписи');expect(inspected?.context).toContain('Мы вам перезвоним');
});
it('skips unreadable text instead of inventing visual details or sending pictures to Lite',async()=>{
 vi.stubEnv('GIGACHAT_VISION_MODEL','');vi.mocked(readImageText).mockResolvedValue(null);
 expect(await inspectSourceImage('поиск работы',image)).toBeNull();expect(gigaImageJSON).not.toHaveBeenCalled();expect(gigaJSON).not.toHaveBeenCalled();
});
it('accepts an explicit negative OCR verdict without requiring invented descriptive fields',async()=>{
 const {imageTextSchema}=await import('../src/image-inspection.js');
 const {runStructured}=await import('../src/structured.js');
 const request=vi.fn().mockResolvedValue({value:{allowed:true,isMeme:false,relevant:false}});
 await expect(runStructured(imageTextSchema,request)).resolves.toEqual({allowed:true,isMeme:false,relevant:false,name:'',description:''});
 expect(request).toHaveBeenCalledTimes(1);
});
it('still requires grounded descriptions and all three decisions for accepted images',async()=>{
 const {imageTextSchema}=await import('../src/image-inspection.js');
 expect(imageTextSchema.safeParse({allowed:true,isMeme:true,relevant:true}).success).toBe(false);
 expect(imageTextSchema.safeParse({allowed:true,isMeme:true,relevant:true,name:'HR',description:'short'}).success).toBe(false);
 expect(imageTextSchema.safeParse({isMeme:false,relevant:false}).success).toBe(false);
});

it('does not require the requested search year to be printed on an otherwise relevant meme',async()=>{
 vi.stubEnv('GIGACHAT_VISION_MODEL','');await inspectSourceImage('поиск работы в 2026 году',image);
 expect(gigaJSON).toHaveBeenCalledWith(expect.stringContaining('не отклоняй подходящую шутку только потому'),{topic:'поиск работы в 2026 году',recognizedText:'Мы вам перезвоним'},expect.anything(),'image_analysis');
});
