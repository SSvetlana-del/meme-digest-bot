import type { VercelRequest,VercelResponse } from '@vercel/node';
import { config } from '../src/config.js';
import { constantEqual,rawBody } from '../src/http.js';
import { updateSchema } from '../src/bot.js';
import { runtime } from '../src/runtime.js';
export default async function handler(req:VercelRequest,res:VercelResponse){
 if(req.method!=='POST')return res.status(405).end();
 try{
  if(!constantEqual(req.headers['x-telegram-bot-api-secret-token'],config().TELEGRAM_WEBHOOK_SECRET))return res.status(401).end();
  let body=req.body;
  if(typeof body==='string')body=JSON.parse(body);
  else if(body===undefined)body=JSON.parse(await rawBody(req));
  const parsed=updateSchema.safeParse(body);
  if(!parsed.success)return res.status(200).json({ignored:true});
  const rt=runtime();
  if(parsed.data.callback_query){try{await rt.telegram.callback(parsed.data.callback_query.id);}catch{}}
  await rt.bot.handle(parsed.data);
  return res.status(200).json({ok:true});
 }catch{
  // Never log Telegram token, topic, Redis URLs, response bodies or credentials.
  console.error('Telegram webhook processing failed');
  return res.status(503).json({error:'Temporary failure'});
 }
}
