import { z } from 'zod';
import type { Job } from './job.js';
import type { StorePort } from './store.js';
import type { QueuePort } from './queue.js';
import type { TelegramPort } from './telegram.js';
import {sourceMessages} from './presentation.js';
import {editKind} from './edit-intent.js';
export const updateSchema=z.object({
 update_id:z.number().int().nonnegative(),
 message:z.object({text:z.string().max(5000).optional(),from:z.object({id:z.number().int()}),chat:z.object({id:z.number().int(),type:z.string()})}).optional(),
 callback_query:z.object({id:z.string(),data:z.string().optional(),from:z.object({id:z.number().int()}),message:z.object({chat:z.object({id:z.number().int(),type:z.string()})}).optional()}).optional(),
});
export const LIMIT_MESSAGE='Два бесплатных поста уже использованы. Спасибо, что попробовали бота! Платный доступ скоро появится. Правки к последнему посту остаются бесплатными: /edit ваш комментарий';
export class Bot {
 constructor(private store:StorePort,private queue:QueuePort,private telegram:TelegramPort){}
 async handle(update:z.infer<typeof updateSchema>){
  const message=update.message;const callback=update.callback_query;
  const user=message?.from.id??callback?.from.id;const chat=message?.chat??callback?.message?.chat;
  if(!chat||!user)return;
  if(chat.type!=='private'){await this.telegram.text(chat.id,'Напишите мне в личные сообщения — темы и правки обрабатываются там.');return;}
  let text=callback?.data==='images'?'/images Замени картинки':message?.text?.trim()??'';
  if(text==='/sources'||callback?.data==='sources'||callback?.data?.startsWith('sources:')){
   const id=callback?.data?.slice('sources:'.length);
   const draft=id&&/^tg-\d+$/.test(id)?await this.store.get(id):await this.store.last(user);
   if(!draft||draft.userId!==user||draft.chatId!==chat.id||draft.stage!=='done'){await this.telegram.text(chat.id,'Источники этого поста уже недоступны. Черновики хранятся 24 часа.');return;}
   for(const message of sourceMessages(draft))await this.telegram.text(chat.id,message);
   return;
  }
  if(callback?.data==='edit'){
   if(!await this.store.last(user)){await this.telegram.text(chat.id,'Сначала подготовьте пост: пришлите тему.');return;}
   await this.store.editing(user,true);await this.telegram.text(chat.id,'Напишите правку: например, «сократи вступление» или «замени картинки». При замене картинок текст сохранится. /cancel — выйти из правок.');return;
  }
  if(callback?.data==='new'||text==='/new'){
   await this.store.editing(user,false);await this.telegram.text(chat.id,'Пришлите новую тему для поиска мемов.');return;
  }
  if(/^\/(start|help)(?:@\w+)?(?:\s|$)/.test(text)){
   await this.telegram.text(chat.id,'Пришлите тему — найду один или два мема со свежими упоминаниями, подготовлю краткий обзор и две картинки. Картинки должны соответствовать описываемым мемам; случайные тематические иллюстрации не подставляю.\n\nПервые два поста бесплатно. /edit текст правки — изменить последний пост бесплатно, /images — заменить картинки без изменения текста, /new — новая тема, /status — лимит, /privacy — данные. Темы 18+ и наркотики не поддерживаются.');return;
  }
  if(text==='/privacy'){
   await this.telegram.text(chat.id,'Темы, черновики и результаты хранятся в Redis до 24 часов; режим правки — до часа. Telegram ID и счетчик бесплатных постов сохраняются для лимита. Тема и правки передаются Гигачату, поисковым сервисам и сайтам-источникам. Не присылайте личные данные. /edit доступен, пока черновик не удален.');return;
  }
  if(text==='/status'){
   const used=await this.store.used(user);await this.telegram.text(chat.id,`Использовано бесплатных постов: ${Math.min(used,2)} из 2. Поиск может занять несколько минут. Неудачный поиск не расходует лимит.\n${used>=2?'Платный доступ скоро появится.':'Можно прислать новую тему.'}`);return;
  }
  if(text==='/cancel'){
   await this.store.editing(user,false);await this.telegram.text(chat.id,'Режим правок выключен. Уже запущенный поиск продолжится.');return;
  }
  if(!text){await this.telegram.text(chat.id,'Пока принимаю только текст. Пришлите тему или /edit с правками.');return;}
  if(text.length>500){await this.telegram.text(chat.id,'Сократите тему или правку до 500 символов.');return;}
  const imageCommand=/^\/images(?:@\w+)?(?:\s|$)/.test(text);
  const isEdit=imageCommand||/^\/edit(?:@\w+)?(?:\s|$)/.test(text)||await this.store.editing(user);
  if(text.startsWith('/')&&!isEdit){await this.telegram.text(chat.id,'Неизвестная команда. /help — как пользоваться ботом.');return;}
  let base:Job|null=null;
  if(isEdit){
   text=text.replace(/^\/(?:edit|images)(?:@\w+)?\s*/,'').trim();
   if(imageCommand&&!text)text='Замени картинки';
   if(!text){await this.store.editing(user,true);await this.telegram.text(chat.id,'Напишите, что изменить в последнем посте.');return;}
   base=await this.store.last(user);
   if(!base?.research||!base.images||!base.post){await this.telegram.text(chat.id,'Черновика для правок пока нет или он уже удален. Сначала пришлите тему.');return;}
  }
  const kind=imageCommand?'images':editKind(text);
  const job:Job={id:`tg-${update.update_id}`,userId:user,chatId:chat.id,topic:base?.topic??text,mode:isEdit?'edit':'new',stage:'moderate',createdAt:new Date().toISOString(),...(base?{editKind:kind,revision:text,previousPost:base.post,...(kind==='images'?{post:base.post}:{}),research:base.research,images:base.images}:{})};
  const result=await this.store.begin(job);
  if(result==='limit'){await this.telegram.text(chat.id,LIMIT_MESSAGE);return;}
  if(result==='busy'){await this.telegram.text(chat.id,'Уже готовлю ваш пост. Дождитесь результата, затем можно будет прислать новую тему или правки.');return;}
  if(result==='duplicate'){
   const existing=await this.store.get(job.id);
   if(existing&&!['done','failed','uncertain','sending'].includes(existing.stage))await this.queue.enqueue(existing);
   return;
  }
  // A publish failure leaves the job intact; Telegram retries the webhook and resumes enqueue.
  await this.queue.enqueue(job);
  await this.store.editing(user,false);
  try{await this.telegram.text(chat.id,isEdit?(kind==='images'?'Приняла правки к картинкам. Сохраню текст и факты, проверю изображения в сохранённых источниках.':kind==='both'?'Приняла правки к тексту и картинкам.':'Приняла правки. Обновлю текст по тем же источникам.'):'Тема принята. Ищу актуальные мемы — буду сообщать о ходе работы.');}catch{}
 }
}
