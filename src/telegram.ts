import { config } from './config.js';
import {cleanEditorialText} from './plain-text.js';
function resultKeyboard(id?:string){return {inline_keyboard:[[{text:'Другие мемы на эту тему',callback_data:id?`again:${id}`:'again'}],[{text:'Новая тема',callback_data:'new'},{text:'Источники и авторы',callback_data:id?`sources:${id}`:'sources'}]]};}
export class TelegramError extends Error {
 constructor(public code:number){super(`Telegram rejected request (${code})`);}
}
export class DeliveryUncertainError extends Error {}
export interface TelegramPort {
 text(chatId:number,text:string,buttons?:boolean|string):Promise<void>;
 caption(chatId:number,messageId:number,text:string,resultId?:string):Promise<void>;
 album(chatId:number,post:string,files:{bytes:Uint8Array;contentType:string}[]):Promise<number[]>;
}
export class Telegram implements TelegramPort {
 private async call(method:string,body:Record<string,unknown>){
  const r=await fetch(`https://api.telegram.org/bot${config().TELEGRAM_BOT_TOKEN}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const d=await r.json() as {ok:boolean;error_code?:number;result:unknown};
  if(!d.ok)throw new TelegramError(d.error_code??r.status);return d.result;
 }
 async text(chatId:number,text:string,buttons:boolean|string=false){
  await this.call('sendMessage',{chat_id:chatId,text:text.slice(0,4000),link_preview_options:{is_disabled:true},...(buttons?{reply_markup:resultKeyboard(typeof buttons==='string'?buttons:undefined)}:{})});
 }
 async callback(id:string){await this.call('answerCallbackQuery',{callback_query_id:id});}
 async caption(chatId:number,messageId:number,text:string,resultId?:string){
  await this.call('editMessageCaption',{chat_id:chatId,message_id:messageId,caption:cleanEditorialText(text),...(resultId?{reply_markup:resultKeyboard(resultId)}:{})});
 }
 async album(chatId:number,post:string,files:{bytes:Uint8Array;contentType:string}[]){
  post=cleanEditorialText(post);
  if(files.length!==2||post.length>1024)throw new Error('Invalid album');
  const form=new FormData();form.set('chat_id',String(chatId));
  const media=files.map((file,i)=>{form.set(`photo${i}`,new Blob([Buffer.from(file.bytes)],{type:file.contentType}),`meme${i}.${file.contentType==='image/png'?'png':'jpg'}`);return {type:'photo',media:`attach://photo${i}`,...(i===0?{caption:post}:{})};});
  form.set('media',JSON.stringify(media));
  let d:{ok:boolean;error_code?:number;result?:{message_id:number}[]};
  try {
   const r=await fetch(`https://api.telegram.org/bot${config().TELEGRAM_BOT_TOKEN}/sendMediaGroup`,{method:'POST',body:form,signal:AbortSignal.timeout(25000)});
   d=await r.json() as typeof d;
  }catch{throw new DeliveryUncertainError('Telegram delivery outcome unknown');}
  if(!d.ok)throw new TelegramError(d.error_code??500);
  if(d.result?.length!==2)throw new DeliveryUncertainError('Telegram album response incomplete');
  return d.result.map(x=>x.message_id);
 }
}
