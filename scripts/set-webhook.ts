import { config } from '../src/config.js';
const env=config();
async function main(){
 const result=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:`${env.APP_URL.replace(/\/$/,'')}/api/webhook`,secret_token:env.TELEGRAM_WEBHOOK_SECRET,allowed_updates:['message','callback_query'],max_connections:10,drop_pending_updates:false}),signal:AbortSignal.timeout(15000)});
 const d=await result.json() as {ok:boolean};if(!d.ok)throw new Error('Telegram rejected webhook registration');
 const info=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getWebhookInfo`,{signal:AbortSignal.timeout(15000)});
 const current=await info.json() as {ok:boolean;result?:{url?:string;pending_update_count?:number}};
 if(!current.ok||current.result?.url!==`${env.APP_URL.replace(/\/$/,'')}/api/webhook`)throw new Error('Webhook verification failed');
 console.log('Webhook registered and verified. Pending updates:',current.result.pending_update_count??0);
}
main().catch(()=>{console.error('Webhook setup failed. Check production URL, environment and Telegram token. No credentials were printed.');process.exitCode=1;});
