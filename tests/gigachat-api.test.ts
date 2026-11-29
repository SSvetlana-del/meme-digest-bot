import {afterEach,it,expect,vi} from 'vitest';
import {completeWithFallback,configuredBase,GIGA_BASES,type GigaRequestBudget} from '../src/gigachat-api.js';
afterEach(()=>vi.restoreAllMocks());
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
const timeout=()=>new DOMException('request timed out','TimeoutError');
function researchBudget():GigaRequestBudget{return {deadline:Date.now()+150000,timeoutMs:65000,timeoutRetriesLeft:1};}
it('gives source analysis 65 seconds and retries a timeout once on the same endpoint',async()=>{
 const signals=vi.spyOn(AbortSignal,'timeout').mockImplementation(()=>new AbortController().signal);
 const notify=vi.fn(async()=>{}),budget={...researchBudget(),onTimeoutRetry:notify};
 const request=vi.fn().mockRejectedValueOnce(timeout()).mockResolvedValueOnce(Response.json({choices:[]}));
 expect((await completeWithFallback(token,payload,GIGA_BASES[0],request,budget)).base).toBe(GIGA_BASES[0]);
 expect(signals.mock.calls.map(call=>call[0])).toEqual([65000,65000]);
 expect(request.mock.calls.map(call=>call[0])).toEqual([GIGA_BASES[0]+'/chat/completions',GIGA_BASES[0]+'/chat/completions']);
 expect(request.mock.calls[0]![1].body).toBe(request.mock.calls[1]![1].body);expect(notify).toHaveBeenCalledTimes(1);expect(budget.timeoutRetriesLeft).toBe(0);
});
it('stops after two timeouts without switching endpoint or fetching models',async()=>{
 const request=vi.fn().mockRejectedValue(timeout());
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request,researchBudget())).rejects.toMatchObject({code:'GIGA_COMPLETION_TIMEOUT'});
 expect(request).toHaveBeenCalledTimes(2);
});
it('also handles a timeout while reading the completion body',async()=>{
 const request=vi.fn().mockResolvedValueOnce({ok:true,status:200,json:vi.fn().mockRejectedValue(timeout())}).mockResolvedValueOnce(Response.json({choices:[]}));
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request,researchBudget())).resolves.toMatchObject({base:GIGA_BASES[0]});
 expect(request).toHaveBeenCalledTimes(2);
});
it.each([401,403,429,500,422])('does not treat HTTP %s as a timeout even with retries enabled',async status=>{
 const request=vi.fn().mockResolvedValue(Response.json({}, {status}));
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request,researchBudget())).rejects.toMatchObject({code:`GIGA_COMPLETION_HTTP_${status}`});expect(request).toHaveBeenCalledTimes(1);
});
it('never exceeds the remaining budget when retrying or falling back after 404',async()=>{
 let now=100000;vi.spyOn(Date,'now').mockImplementation(()=>now);
 const signals=vi.spyOn(AbortSignal,'timeout').mockImplementation(()=>new AbortController().signal);
 const request=vi.fn().mockImplementationOnce(async()=>{now+=35000;return Response.json({}, {status:404});}).mockResolvedValueOnce(Response.json({choices:[]}));
 await completeWithFallback(token,payload,GIGA_BASES[0],request,{deadline:180000,timeoutMs:65000,timeoutRetriesLeft:1});
 expect(signals.mock.calls.map(call=>call[0])).toEqual([65000,45000]);
});
it('does not retry when the total budget is already spent',async()=>{
 let now=100000;vi.spyOn(Date,'now').mockImplementation(()=>now);
 const request=vi.fn().mockImplementation(async()=>{now+=150000;throw timeout();});
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request,researchBudget())).rejects.toMatchObject({code:'GIGA_COMPLETION_TIMEOUT'});expect(request).toHaveBeenCalledTimes(1);
});
it('keeps the retry if sending its status fails, and does not retry invalid API JSON',async()=>{
 const request=vi.fn().mockRejectedValueOnce(timeout()).mockResolvedValueOnce(Response.json({choices:[]}));
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],request,{...researchBudget(),onTimeoutRetry:async()=>{throw new Error('Telegram unavailable');}})).resolves.toMatchObject({base:GIGA_BASES[0]});
 const invalid=vi.fn().mockResolvedValue(new Response('not JSON',{headers:{'Content-Type':'application/json'}}));
 await expect(completeWithFallback(token,payload,GIGA_BASES[0],invalid,researchBudget())).rejects.toMatchObject({code:'GIGA_API_RESPONSE_INVALID'});expect(invalid).toHaveBeenCalledTimes(1);
});
