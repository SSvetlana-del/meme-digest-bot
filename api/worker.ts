import type { VercelRequest,VercelResponse } from '@vercel/node';
import { Receiver } from '@upstash/qstash';
import { z } from 'zod';
import { config } from '../src/config.js';
import { rawBody } from '../src/http.js';
import { runtime } from '../src/runtime.js';
export default async function handler(req:VercelRequest,res:VercelResponse){
 if(req.method!=='POST')return res.status(405).end();
 try{
  const env=config();const body=await rawBody(req);const signature=req.headers['upstash-signature'];
  if(typeof signature!=='string')return res.status(401).end();
  let valid=false;
  try{valid=await new Receiver({currentSigningKey:env.QSTASH_CURRENT_SIGNING_KEY,nextSigningKey:env.QSTASH_NEXT_SIGNING_KEY}).verify({body,signature,url:`${env.APP_URL.replace(/\/$/,'')}/api/worker`});}catch{}
  if(!valid)return res.status(401).end();
  const parsed=z.object({jobId:z.string().regex(/^tg-\d+$/)}).safeParse(JSON.parse(body));
  if(!parsed.success)return res.status(400).end();
  await runtime().worker.step(parsed.data.jobId);
  return res.status(200).json({ok:true});
 }catch{
  console.error('Worker transient failure');return res.status(503).json({error:'Temporary failure'});
 }
}
