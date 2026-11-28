export interface WebhookSettings {TELEGRAM_BOT_TOKEN:string;TELEGRAM_WEBHOOK_SECRET:string;APP_URL:string}
export class SetupError extends Error {}
export async function registerWebhook(env:WebhookSettings,request:typeof fetch=fetch){
 const base=`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}`;
 async function call(method:string,body?:Record<string,unknown>){
  let r:Response;
  try{r=await request(`${base}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body??{}),signal:AbortSignal.timeout(15000)});}catch{throw new SetupError('Telegram временно недоступен. Повторите позже.');}
  const data=await r.json() as {ok?:boolean;result?:Record<string,unknown>};
  if(!r.ok||!data.ok||!data.result)throw new SetupError('Telegram отклонил запрос. Проверьте TELEGRAM_BOT_TOKEN в Vercel и выполните Redeploy.');
  return data.result;
 }
 // Telegram returns result:true for setWebhook, handled separately below.
 const me=await call('getMe');
 const username=me.username;
 if(typeof username!=='string'||!/^\w+$/.test(username))throw new SetupError('Не удалось определить имя Telegram-бота.');
 const url=`${env.APP_URL.replace(/\/$/,'')}/api/webhook`;
 let registration:Response;
 try{registration=await request(`${base}/setWebhook`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:['message','callback_query'],max_connections:10,drop_pending_updates:false}),signal:AbortSignal.timeout(15000)});}catch{throw new SetupError('Telegram не подтвердил подключение. Повторите позже.');}
 const result=await registration.json() as {ok?:boolean;result?:boolean};
 if(!registration.ok||!result.ok||result.result!==true)throw new SetupError('Telegram не подключил webhook. Проверьте APP_URL и токен бота в Vercel.');
 const info=await call('getWebhookInfo');
 if(info.url!==url)throw new SetupError('Адрес webhook не совпал с APP_URL. Проверьте настройки.');
 return {botUrl:`https://t.me/${username}`,pendingUpdates:typeof info.pending_update_count==='number'?info.pending_update_count:0};
}
