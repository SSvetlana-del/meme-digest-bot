import {it,expect,vi} from 'vitest';
import {completeWithFallback,configuredBase,GIGA_BASES} from '../src/gigachat-api.js';
const token='test-token',payload={model:'GigaChat',messages:[{role:'user',content:'test'}]};
it('retries exactly once through the compatible official endpoint after 404',async()=>{
 const request=vi.fn().mockResolvedValueOnce(Response.json({error:'not found'},{status:404})).mockResolvedValueOnce(Response.json({choices:[{message:{content:'ok'}}]}));
 const result=await completeWithFallback(token,payload,GIGA_BASES[0],request);
 expect(result.base).toBe(GIGA_BASES[1]);expect(request).toHaveBeenCalledTimes(2);
 expect(request.mock.calls[1]![0]).toBe('https://gigachat.devices.sberbank.ru/api/v1/chat/completions');
 expect(JSON.parse(request.mock.calls[1]![1].body)).toEqual(payload);
});
it('does not duplicate a successful request',async()=>{
 const request=vi.fn().mockResolvedValue(Response.json({choices:[]}));
 await completeWithFallback(token,payload,GIGA_BASES[0],request);expect(request).toHaveBeenCalledTimes(1);
});
it('retains a bounded technical request ID and rejects arbitrary header text',async()=>{
 const request=vi.fn().mockResolvedValueOnce(Response.json({choices:[]},{headers:{'x-request-id':'trace-123'}})).mockResolvedValueOnce(Response.json({choices:[]},{headers:{'x-request-id':'unexpected provider text'}}));
 expect((await completeWithFallback(token,payload,GIGA_BASES[0],request)).requestId).toBe('trace-123');
 expect((await completeWithFallback(token,payload,GIGA_BASES[0],request)).requestId).toBeUndefined();
});
it.each([401,403,429,500])('does not try another endpoint for HTTP %s',async status=>{
 const request=vi.fn().mockResolvedValue(Response.json({error:'rejected'},{status}));
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request)).rejects.toMatchObject({code:`GIGA_COMPLETION_HTTP_${status}`});expect(request).toHaveBeenCalledTimes(1);
});
it('lists actual model IDs after both endpoints return 404 without silently changing model',async()=>{
 const request=vi.fn().mockResolvedValueOnce(Response.json({}, {status:404})).mockResolvedValueOnce(Response.json({}, {status:404})).mockResolvedValueOnce(Response.json({data:[{id:'GigaChat-2-Lite'}]})).mockResolvedValueOnce(Response.json({}, {status:404}));
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request)).rejects.toMatchObject({code:'GIGA_MODEL_UNAVAILABLE',hint:expect.stringContaining('GigaChat-2-Lite')});
 expect(request.mock.calls.filter(([,init])=>init.method==='POST')).toHaveLength(2);
});
it('does not invent a model diagnosis if discovery also fails',async()=>{
 const request=vi.fn().mockResolvedValue(Response.json({}, {status:404}));
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request)).rejects.toMatchObject({code:'GIGA_API_NOT_FOUND'});
});
it('does not send bearer tokens to arbitrary configured hosts',()=>{
 expect(()=>configuredBase('https://attacker.example/v1')).toThrow();expect(configuredBase(GIGA_BASES[1]+'/')).toBe(GIGA_BASES[1]);
});
