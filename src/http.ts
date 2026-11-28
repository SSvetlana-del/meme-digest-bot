import type { VercelRequest } from '@vercel/node';
import { timingSafeEqual } from 'node:crypto';
export function constantEqual(a:unknown,b:string){return typeof a==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));}
export async function rawBody(req:VercelRequest,max=20000):Promise<string>{
 // For QStash publish Content-Type: text/plain, so Vercel preserves the exact signed body.
 if(typeof req.body==='string'){if(Buffer.byteLength(req.body)>max)throw new Error('Body too large');return req.body;}
 if(Buffer.isBuffer(req.body)){if(req.body.byteLength>max)throw new Error('Body too large');return req.body.toString('utf8');}
 if(req.body!==undefined)throw new Error('Raw body required');
 let length=0;const chunks:Buffer[]=[];
 for await(const part of req){const chunk=Buffer.from(part);length+=chunk.length;if(length>max)throw new Error('Body too large');chunks.push(chunk);}
 return Buffer.concat(chunks).toString('utf8');
}
