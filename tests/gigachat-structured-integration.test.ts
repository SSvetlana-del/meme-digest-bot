import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {z} from 'zod';
const {http}=vi.hoisted(()=>({http:vi.fn()}));
vi.mock('undici',()=>({fetch:http,Agent:class{},EnvHttpProxyAgent:class{},FormData:globalThis.FormData}));
const oauth=()=>Response.json({access_token:'fake-access-token',expires_at:Date.now()+3600000});
const reply=(args:unknown,finish='function_call')=>Response.json({choices:[{message:{role:'assistant',content:'',function_call:{name:'provide_result',arguments:args}},finish_reason:finish}]});
beforeEach(()=>{vi.resetModules();http.mockReset();vi.stubEnv('GIGACHAT_CREDENTIALS','fake-authorization-key');});
afterEach(()=>{vi.unstubAllEnvs();vi.restoreAllMocks();});
it('requests real API function arguments instead of relying solely on prose JSON instructions',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(reply({allowed:true}));
 const {gigaJSON}=await import('../src/gigachat.js');
 expect(await gigaJSON('Модерация',{topic:'кот'},z.object({allowed:z.boolean()}))).toEqual({allowed:true});
 const body=JSON.parse(http.mock.calls[1]![1].body);expect(body.function_call).toEqual({name:'provide_result'});expect(body.functions).toHaveLength(1);expect(body.functions[0].parameters.properties.allowed.type).toBe('boolean');expect(body.functions[0].parameters).not.toHaveProperty('$schema');
});
it('requests the full native JSON schema for research, including lengths, array limits and exact IDs',async()=>{
 const value={memes:[{name:'Котёнок',imageIds:['s1-img1']}]};
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({choices:[{message:{content:JSON.stringify(value)},finish_reason:'stop'}]}));
 const {gigaJSON}=await import('../src/gigachat.js');
 const schema=z.object({memes:z.array(z.object({name:z.string().min(2).max(120),imageIds:z.array(z.enum(['s1-img1','s1-img2'])).min(1).max(2)})).min(1).max(2)});
 expect(await gigaJSON('Research',{},schema,'research_sources')).toEqual(value);
 const body=JSON.parse(http.mock.calls[1]![1].body);
 expect(body.function_call).toBe('none');expect(body).not.toHaveProperty('functions');
 expect(body.response_format).toMatchObject({type:'json_schema',strict:true,schema:{properties:{memes:{minItems:1,maxItems:2,items:{properties:{name:{minLength:2,maxLength:120},imageIds:{minItems:1,maxItems:2,items:{enum:['s1-img1','s1-img2']}}}}}}}});
});
it('uses a single compatible function fallback if native research schema is rejected',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({}, {status:422})).mockResolvedValueOnce(reply({memes:[]}));
 const {gigaJSON}=await import('../src/gigachat.js');
 expect(await gigaJSON('Research',{},z.object({memes:z.array(z.string())}),'research_sources')).toEqual({memes:[]});
 expect(JSON.parse(http.mock.calls[1]![1].body).response_format.type).toBe('json_schema');
 expect(JSON.parse(http.mock.calls[2]![1].body).function_call).toEqual({name:'provide_result'});
});
it('does not cycle between incompatible formats during JSON repair',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({}, {status:422})).mockResolvedValueOnce(reply({memes:null})).mockResolvedValueOnce(Response.json({}, {status:422}));
 const {gigaJSON}=await import('../src/gigachat.js');
 await expect(gigaJSON('Research',{},z.object({memes:z.array(z.string())}),'research_sources')).rejects.toMatchObject({code:'GIGA_COMPLETION_HTTP_422'});
 expect(http).toHaveBeenCalledTimes(4);
});
it('supports JSON-string function arguments and does not turn explicit false into true',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(reply('{"allowed":"false"}'));
 const {gigaJSON}=await import('../src/gigachat.js');expect(await gigaJSON('Модерация',{},z.object({allowed:z.boolean()}))).toEqual({allowed:false});
});
it('falls back to native response_format if a model rejects custom function parameters',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({error:'unsupported'},{status:422})).mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"allowed":true}'},finish_reason:'stop'}]}));
 const {gigaJSON}=await import('../src/gigachat.js');expect(await gigaJSON('Модерация',{},z.object({allowed:z.boolean()}))).toEqual({allowed:true});
 const body=JSON.parse(http.mock.calls[2]![1].body);expect(body.response_format).toMatchObject({type:'json_schema',strict:true});expect(body.function_call).toBe('none');
});
it('repairs the actual failed schema and gets a larger bounded budget after truncation',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(reply('{"allowed":','length')).mockResolvedValueOnce(reply({allowed:true}));
 const {gigaJSON}=await import('../src/gigachat.js');expect(await gigaJSON('Модерация',{},z.object({allowed:z.boolean()}))).toEqual({allowed:true});
 const body=JSON.parse(http.mock.calls[2]![1].body);expect(body.max_tokens).toBe(6000);expect(JSON.parse(body.messages[1].content)).toMatchObject({previousOutput:'{"allowed":',validationIssues:[{code:'truncated',path:''}]});
});
it('does not retry or accept a provider safety refusal',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(reply({allowed:true},'blacklist'));
 const {gigaJSON}=await import('../src/gigachat.js');await expect(gigaJSON('Модерация',{},z.object({allowed:z.boolean()}))).rejects.toMatchObject({code:'GIGA_OUTPUT_BLOCKED'});expect(http).toHaveBeenCalledTimes(2);
});
it.each(['research_queries','research_sources'] as const)('identifies refusal during %s without replaying the request or logging its contents',async operation=>{
 const warning=vi.spyOn(console,'warn').mockImplementation(()=>{});
 const response=reply({},'blacklist');response.headers.set('x-request-id','provider-request-123');
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(response);
 const {gigaJSON}=await import('../src/gigachat.js');
 await expect(gigaJSON('private system text',{topic:'private user text'},z.object({queries:z.array(z.string())}),operation)).rejects.toMatchObject({code:'GIGA_OUTPUT_BLOCKED_'+operation.toUpperCase()});
 expect(http).toHaveBeenCalledTimes(2);
 expect(warning).toHaveBeenCalledWith('GigaChat provider refusal',expect.objectContaining({requestId:'provider-request-123'}));
 expect(JSON.stringify(warning.mock.calls)).not.toMatch(/private|fake-access-token|fake-authorization-key/);
});

it('provides exact field limits on repair, including constraints omitted from portable function schema',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(reply({queries:['a','b','c']})).mockResolvedValueOnce(reply({queries:['мем кот','мем PHP','cat meme']}));
 const {gigaJSON}=await import('../src/gigachat.js');const schema=z.object({queries:z.array(z.string().min(3)).length(3)});
 expect((await gigaJSON('Поиск',{},schema)).queries).toHaveLength(3);
 const repaired=JSON.parse(JSON.parse(http.mock.calls[2]![1].body).messages[1].content);
 expect(repaired.validationSchema.properties.queries.items.minLength).toBe(3);expect(repaired.validationIssues[0].path).toBe('queries.0');
});
it('recovers source analysis after one timeout without changing model, sources or API endpoint',async()=>{
 const notify=vi.fn(async()=>{});
 http.mockResolvedValueOnce(oauth()).mockRejectedValueOnce(new DOMException('slow model','TimeoutError')).mockResolvedValueOnce(reply({allowed:true}));
 const {gigaJSON}=await import('../src/gigachat.js');
 expect(await gigaJSON('Research',{sources:['saved-source']},z.object({allowed:z.boolean()}),'research_sources',notify)).toEqual({allowed:true});
 expect(http).toHaveBeenCalledTimes(3);expect(notify).toHaveBeenCalledTimes(1);
 expect(http.mock.calls[1]![0]).toBe(http.mock.calls[2]![0]);expect(http.mock.calls[1]![1].body).toBe(http.mock.calls[2]![1].body);
});
it.each(['research_queries','research_sources'] as const)('reports a precise phase after exhausting timeout retries in %s',async operation=>{
 http.mockResolvedValueOnce(oauth()).mockRejectedValue(new DOMException('slow model','TimeoutError'));
 const {gigaJSON}=await import('../src/gigachat.js');
 await expect(gigaJSON('Research',{},z.object({allowed:z.boolean()}),operation)).rejects.toMatchObject({code:'GIGA_COMPLETION_TIMEOUT_'+operation.toUpperCase()});expect(http).toHaveBeenCalledTimes(3);
});
it('shares its one timeout retry across function fallback and JSON repair instead of multiplying attempts',async()=>{
 const notify=vi.fn(async()=>{});
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({}, {status:422}))
  .mockRejectedValueOnce(new DOMException('slow model','TimeoutError'))
  .mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"allowed":null}'},finish_reason:'stop'}]}))
  .mockRejectedValueOnce(new DOMException('slow repair','TimeoutError'));
 const {gigaJSON}=await import('../src/gigachat.js');
 await expect(gigaJSON('Research',{},z.object({allowed:z.boolean()}),'research_sources',notify)).rejects.toMatchObject({code:'GIGA_COMPLETION_TIMEOUT_RESEARCH_SOURCES'});
 expect(http).toHaveBeenCalledTimes(5);expect(notify).toHaveBeenCalledTimes(1);
});
it('uploads one ready image, reads it through attachments with the configured model, and deletes the temporary file',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({id:'file-123'})).mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"name":"Ожидание HR"}'},finish_reason:'stop'}]})).mockResolvedValueOnce(Response.json({deleted:true}));
 const {gigaImageJSON}=await import('../src/gigachat.js');
 expect(await gigaImageJSON('Read the image',{topic:'поиск работы'},z.object({name:z.string()}),{bytes:new Uint8Array([1,2]),contentType:'image/jpeg'})).toEqual({name:'Ожидание HR'});
 const form=http.mock.calls[1]![1].body as FormData;expect(form.get('purpose')).toBe('general');expect(form.get('file')).toBeInstanceOf(Blob);
 const body=JSON.parse(http.mock.calls[2]![1].body);expect(body.messages[1].attachments).toEqual(['file-123']);expect(body.model).toBe('GigaChat');expect(body.function_call).toBe('none');expect(body).not.toHaveProperty('functions');
 expect(body).not.toHaveProperty('response_format');
 expect(http.mock.calls[3]![0]).toMatch(/\/files\/file-123\/delete$/);expect(http.mock.calls[3]![1].method).toBe('POST');
});
it('deletes an uploaded image after a provider safety refusal without accepting or retrying it',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({id:'file-123'})).mockResolvedValueOnce(reply({},'blacklist')).mockResolvedValueOnce(Response.json({deleted:true}));
 const {gigaImageJSON}=await import('../src/gigachat.js');
 await expect(gigaImageJSON('Read',{},z.object({name:z.string()}),{bytes:new Uint8Array([1]),contentType:'image/png'})).rejects.toMatchObject({code:'GIGA_OUTPUT_BLOCKED_IMAGE_ANALYSIS'});
 expect(http).toHaveBeenCalledTimes(4);expect(http.mock.calls[3]![0]).toMatch(/\/delete$/);
});
it('does not silently upgrade the model when it rejects image input',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({id:'file-123'})).mockResolvedValueOnce(Response.json({}, {status:422})).mockResolvedValueOnce(Response.json({deleted:true}));
 const {gigaImageJSON}=await import('../src/gigachat.js');
 await expect(gigaImageJSON('Read',{},z.object({name:z.string()}),{bytes:new Uint8Array([1]),contentType:'image/png'})).rejects.toMatchObject({code:'GIGA_IMAGE_REQUEST_REJECTED'});
 expect(JSON.parse(http.mock.calls[2]![1].body).model).toBe('GigaChat');expect(http.mock.calls[3]![0]).toMatch(/\/delete$/);expect(http).toHaveBeenCalledTimes(4);
});
it('uses a vision model only when explicitly selected and leaves the text model unchanged',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({id:'file-123'})).mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"name":"Мем"}'},finish_reason:'stop'}]})).mockResolvedValueOnce(Response.json({deleted:true})).mockResolvedValueOnce(Response.json({choices:[{message:{content:'Текст'},finish_reason:'stop'}]}));
 const {gigaImageJSON,gigaText}=await import('../src/gigachat.js');await gigaImageJSON('Read',{},z.object({name:z.string()}),{bytes:new Uint8Array([1]),contentType:'image/jpeg'},'GigaChat-2-Pro');await gigaText('Write',{});
 expect(JSON.parse(http.mock.calls[2]![1].body).model).toBe('GigaChat-2-Pro');expect(JSON.parse(http.mock.calls[4]![1].body).model).toBe('GigaChat');
});
it('uploads through the compatible official host after 404 and keeps file use and cleanup on that host',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({}, {status:404})).mockResolvedValueOnce(Response.json({id:'file-123'})).mockResolvedValueOnce(Response.json({choices:[{message:{content:'{"name":"Мем"}'},finish_reason:'stop'}]})).mockResolvedValueOnce(Response.json({deleted:true}));
 const {gigaImageJSON}=await import('../src/gigachat.js');await expect(gigaImageJSON('Read',{},z.object({name:z.string()}),{bytes:new Uint8Array([1]),contentType:'image/jpeg'})).resolves.toEqual({name:'Мем'});
 expect(http.mock.calls.slice(2).every(call=>String(call[0]).startsWith('https://gigachat.devices.sberbank.ru/api/v1/'))).toBe(true);
});
it('switches malformed native image JSON to a forced function for its only repair attempt',async()=>{
 http.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(Response.json({choices:[{message:{content:'This is not JSON'},finish_reason:'stop'}]})).mockResolvedValueOnce(reply({allowed:true,isMeme:false,relevant:false}));
 const {gigaJSON}=await import('../src/gigachat.js');const schema=z.object({allowed:z.boolean(),isMeme:z.boolean(),relevant:z.boolean()});
 expect(await gigaJSON('Classify OCR',{recognizedText:'caption'},schema,'image_analysis')).toEqual({allowed:true,isMeme:false,relevant:false});
 const first=JSON.parse(http.mock.calls[1]![1].body),second=JSON.parse(http.mock.calls[2]![1].body);
 expect(first.response_format.type).toBe('json_schema');expect(second.function_call).toEqual({name:'provide_result'});expect(second.response_format).toBeUndefined();
 expect(JSON.parse(second.messages[1].content)).toMatchObject({previousOutput:'This is not JSON',validationIssues:[{code:'json_syntax',path:''}]});expect(http).toHaveBeenCalledTimes(3);
});
