import type { VercelRequest,VercelResponse } from '@vercel/node';
import { Redis } from '@upstash/redis';
import { config } from '../src/config.js';
import { constantEqual } from '../src/http.js';
import { registerWebhook,SetupError } from '../src/webhook-setup.js';
import { diagnoseGiga } from '../src/diagnostics.js';
export default async function handler(req:VercelRequest,res:VercelResponse){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 if(req.method!=='POST')return res.status(405).end();
 try{
  const env=config();
  if(req.headers.origin!==new URL(env.APP_URL).origin)return res.status(403).json({error:'Откройте страницу подключения на production-домене бота.'});
  let body:unknown=req.body;
  if(typeof body==='string'){if(body.length>1024)return res.status(413).end();try{body=JSON.parse(body);}catch{return res.status(400).end();}}
  const secret=typeof body==='object'&&body!==null?'secret' in body?body.secret:undefined:undefined;
  if(!constantEqual(secret,env.TELEGRAM_WEBHOOK_SECRET))return res.status(401).json({error:'Секрет не совпал. Введите значение TELEGRAM_WEBHOOK_SECRET из Vercel, без пробелов.'});
  if(!process.env.GIGACHAT_CREDENTIALS?.trim())return res.status(400).json({error:'Не заполнена GIGACHAT_CREDENTIALS. Добавьте ключ в Vercel и выполните Redeploy.'});
  try{await new Redis({url:env.UPSTASH_REDIS_REST_URL,token:env.UPSTASH_REDIS_REST_TOKEN}).ping();}catch{return res.status(502).json({error:'Redis недоступен. Проверьте UPSTASH_REDIS_REST_URL и UPSTASH_REDIS_REST_TOKEN в Vercel.'});}
  if(typeof body==='object'&&body!==null&&'action' in body&&body.action==='diagnose'){
   const checks=await diagnoseGiga();
   return res.status(200).json({ok:true,diagnostic:checks});
  }
  const result=await registerWebhook(env);
  return res.status(200).json({ok:true,...result});
 }catch(error){
  if(error instanceof SetupError)return res.status(502).json({error:error.message});
  return res.status(503).json({error:'Не удалось завершить подключение. Проверьте переменные Vercel и статус последнего деплоя.'});
 }
}
