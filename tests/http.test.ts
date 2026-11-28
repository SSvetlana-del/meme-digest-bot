import { it,expect } from 'vitest';
import { createHmac,createHash } from 'node:crypto';
import { Receiver } from '@upstash/qstash';
import { constantEqual,rawBody } from '../src/http.js';
import type { VercelRequest } from '@vercel/node';
it('compares webhook secrets without accepting repeated headers or unequal buffers',()=>{
 expect(constantEqual('a'.repeat(32),'a'.repeat(32))).toBe(true);
 expect(constantEqual(['a'.repeat(32)],'a'.repeat(32))).toBe(false);
 expect(constantEqual('a'.repeat(31),'a'.repeat(32))).toBe(false);
});
it('keeps exact raw body and rejects already-parsed JSON for signature validation',async()=>{
 const signed=' {"jobId": "tg-1"} ';
 expect(await rawBody({body:signed} as VercelRequest)).toBe(signed);
 await expect(rawBody({body:{jobId:'tg-1'}} as VercelRequest)).rejects.toThrow('Raw body');
});
it('rejects forged QStash signatures and changed message bodies',async()=>{
 const key='test-signing-key',body='{"jobId":"tg-1"}',url='https://bot.example/api/worker';
 const payload={iss:'Upstash',sub:url,exp:Math.floor(Date.now()/1000)+60,nbf:Math.floor(Date.now()/1000)-1,body:createHash('sha256').update(body).digest('base64url')};
 const input=[{alg:'HS256',typ:'JWT'},payload].map(o=>Buffer.from(JSON.stringify(o)).toString('base64url')).join('.');
 const signature=input+'.'+createHmac('sha256',key).update(input).digest('base64url');
 const receiver=new Receiver({currentSigningKey:key,nextSigningKey:'next'});
 expect(await receiver.verify({body,signature,url})).toBe(true);
 await expect(receiver.verify({body:body+' ',signature,url})).rejects.toThrow();
 await expect(receiver.verify({body,signature,url:'https://evil.example/api/worker'})).rejects.toThrow();
});
