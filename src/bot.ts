import { z } from 'zod';
import type { Job } from './job.js';
import type { StorePort } from './store.js';
import type { QueuePort } from './queue.js';
import type { TelegramPort } from './telegram.js';
import {sourceMessages} from './presentation.js';
import {normalizedTopic} from './topics.js';
import {exclusionsFrom} from './novelty.js';
import {cleanEditorialText} from './plain-text.js';
export const updateSchema=z.object({
 update_id:z.number().int().nonnegative(),
 message:z.object({text:z.string().max(5000).optional(),from:z.object({id:z.number().int(),username:z.string().optional()}),chat:z.object({id:z.number().int(),type:z.string()})}).optional(),
 callback_query:z.object({id:z.string(),data:z.string().optional(),from:z.object({id:z.number().int(),username:z.string().optional()}),message:z.object({chat:z.object({id:z.number().int(),type:z.string()})}).optional()}).optional(),
});
export const LIMIT_MESSAGE='Две бесплатные темы уже использованы. Для одной из них доступна одна дополнительная подборка: нажмите «Другие мемы на эту тему» под её результатом. Платный доступ скоро появится.';
export const REROLL_LIMIT_MESSAGE='Одна бесплатная дополнительная подборка уже использована. Платный доступ скоро появится.';
export class Bot {
 constructor(private store:StorePort,private queue:QueuePort,private telegram:TelegramPort){}
 async handle(update:z.infer<typeof updateSchema>){
  const message=update.message,callback=update.callback_query;
  const user=message?.from.id??callback?.from.id,chat=message?.chat??callback?.message?.chat;
  if(!chat||!user)return;
  if(chat.type!=='private'){await this.telegram.text(chat.id,'Напишите мне в личные сообщения — темы обрабатываются там.');return;}
  const exempt=await this.store.quotaExempt(user,message?.from.username??callback?.from.username);
  const text=message?.text?.trim()??'',data=callback?.data;
  if(text==='/sources'||data==='sources'||data?.startsWith('sources:')){
   const id=data?.slice('sources:'.length);
   const draft=id&&/^tg-\d+$/.test(id)?await this.store.get(id):await this.store.last(user);
   if(!draft||draft.userId!==user||draft.chatId!==chat.id||draft.stage!=='done'){await this.telegram.text(chat.id,'Источники этого поста уже недоступны. Результаты хранятся 24 часа.');return;}
   for(const part of sourceMessages(draft))await this.telegram.text(chat.id,part);
   return;
  }
  if(data==='new'||text==='/new'){
   await this.store.editing(user,false);await this.telegram.text(chat.id,'Пришлите новую тему для поиска мемов.');return;
  }
  if(/^\/(start|help)(?:@\w+)?(?:\s|$)/.test(text)){
   await this.telegram.text(chat.id,'Пришлите тему — найду мемы со свежими упоминаниями, подготовлю краткий обзор и две соответствующие картинки.\n\n'+(exempt?'Для вашего аккаунта включён безлимитный доступ к новым темам и повторным подборкам. /debug — диагностика последнего запроса. ':'Бесплатно: два запроса на разные темы и одна дополнительная подборка других мемов по любой из этих тем — всего на пользователя. ')+'Нажмите «Другие мемы на эту тему» под результатом или /again для последней темы. /new — новая тема, /status — лимит, /sources — источники, /clean — убрать разметку из последнего поста без расходования попытки, /privacy — данные. Неудачный поиск не расходует попытку. Темы 18+ и наркотики не поддерживаются.');return;
  }
  if(text==='/privacy'){
   await this.telegram.text(chat.id,'Темы, результаты и задания хранятся в Redis до 24 часов. Telegram ID, счётчики двух тем и одной дополнительной подборки, а также хеши использованных тем сохраняются для лимита. Тема передаётся Гигачату, поисковым сервисам и сайтам-источникам. Не присылайте личные данные. Повторная подборка доступна, пока сохранён исходный результат.');return;
  }
  if(text==='/status'){
   if(exempt){await this.telegram.text(chat.id,'Для вашего аккаунта включён безлимитный доступ: новые темы и повторные подборки без ограничений по количеству. /again — другие мемы по последней теме.');return;}
   const [used,rerolls]=await Promise.all([this.store.used(user),this.store.rerollsUsed(user)]);
   await this.telegram.text(chat.id,`Использовано тем: ${Math.min(used,2)} из 2. Дополнительных подборок: ${Math.min(rerolls,1)} из 1 на пользователя. Неудачный поиск не расходует попытку.\n${used>=2&&rerolls>=1?'Бесплатный лимит исчерпан. Платный доступ скоро появится.':used>=2?'Можно запросить другие мемы по одной из прежних тем.':'Можно прислать новую тему.'}`);return;
  }
  if(text==='/debug'){
   if(!exempt){await this.telegram.text(chat.id,'Техническая диагностика доступна владельцу бота.');return;}
   const attempt=await this.store.lastAttempt(user);
   if(!attempt||attempt.userId!==user||attempt.chatId!==chat.id){await this.telegram.text(chat.id,'Диагностика появится после следующего запроса. Старые ошибки без сохранённых деталей восстановить нельзя.');return;}
   const details=attempt.errorDiagnostics;
   const rows=[`Задание: ${attempt.id}`,`Этап: ${attempt.failedStage??attempt.stage}`,`Код: ${attempt.error??'ошибки нет'}`];
   if(details)rows.push(`Проверка: ${details.task}`,`Причина: ${details.reason}`,...details.issues.map(issue=>`${issue.path||'(корень)'}: ${issue.code}${issue.received?` (тип: ${issue.received})`:''}`));
   else if(attempt.stage==='failed')rows.push('Подробности проверки структуры не сохранены для этой ошибки.');
   if(details?.selection){const n=details.selection;rows.push(`Источников: ${n.sources}. Картинок: ${n.candidates}, доступно для отбора: ${n.eligible}.`,`Подтверждено чтением: ${n.accepted}, отклонено: ${n.rejected}, сбой разбора: ${n.unavailable}, не прочитано: ${n.pending}.`);}
   if(attempt.stage==='failed'&&attempt.preparedResearch){
    rows.push('Публикации в подборке:',...attempt.preparedResearch.sources.slice(0,3).map(s=>`${s.id}: ${s.title.slice(0,120)} — ${s.url.slice(0,220)}`));
   }
   if(attempt.inspectionFormatFailures)rows.push(`Пропущено картинок с неверным форматом ответа: ${attempt.inspectionFormatFailures}`,...(attempt.inspectionDiagnostics?.issues??[]).map(issue=>`Разбор картинки: ${issue.path||'(корень)'}: ${issue.code}`));
   await this.telegram.text(chat.id,rows.join('\n'));return;
  }
  if(text==='/clean'){
   const draft=await this.store.last(user);
   if(!draft?.post||draft.userId!==user||draft.chatId!==chat.id||draft.stage!=='done'||!draft.messageIds?.[0]){await this.telegram.text(chat.id,'Не найден сохранённый пост для очистки. Новые посты будут приходить без разметки.');return;}
   const plain=cleanEditorialText(draft.post);
   if(plain===draft.post){await this.telegram.text(chat.id,'В последнем посте уже нет этой разметки. Лимит не изменился.');return;}
   try{
    await this.telegram.caption(chat.id,draft.messageIds[0],plain,draft.id);
    await this.store.save({...draft,post:plain});
   }catch{await this.telegram.text(chat.id,'Не удалось обновить подпись поста. Попробуйте /clean позже. Лимит не изменился.');return;}
   await this.telegram.text(chat.id,'Убрала разметку из последнего поста. Мемы, картинки и лимит не изменились.');return;
  }
  if(text==='/cancel'){
   await this.store.editing(user,false);await this.telegram.text(chat.id,'Пришлите тему или /again. Уже запущенный поиск продолжится.');return;
  }
  // Old keyboards and commands now use the same single reroll allowance.
  const legacy=data==='edit'||data==='images'||/^\/(?:edit|images)(?:@\w+)?(?:\s|$)/.test(text);
  const explicit=legacy||data==='again'||data?.startsWith('again:')||/^\/again(?:@\w+)?(?:\s|$)/.test(text);
  if(!text&&!explicit){await this.telegram.text(chat.id,'Пришлите тему текстом или нажмите «Другие мемы на эту тему».');return;}
  if(text.length>500){await this.telegram.text(chat.id,'Сократите тему до 500 символов.');return;}
  if(text.startsWith('/')&&!explicit){await this.telegram.text(chat.id,'Неизвестная команда. /help — как пользоваться ботом.');return;}
  const sourceId=data?.startsWith('again:')?data.slice('again:'.length):undefined;
  if(sourceId&&!/^tg-\d+$/.test(sourceId)){await this.telegram.text(chat.id,'Не удалось определить исходный результат. Используйте /again.');return;}
  let base:Job|null=explicit?(sourceId?await this.store.get(sourceId):await this.store.last(user)):await this.store.topic(user,text);
  // Migrate the last result created before the per-topic index was introduced.
  if(!base&&!explicit){const last=await this.store.last(user);if(last&&normalizedTopic(last.topic)===normalizedTopic(text))base=last;}
  if(base&&(base.userId!==user||base.chatId!==chat.id||base.stage!=='done'))base=null;
  if(explicit&&!base?.research){await this.telegram.text(chat.id,'Исходный результат не найден или уже удалён. Он хранится 24 часа. Сначала пришлите новую тему.');return;}
  const repeat=Boolean(base?.research);
  const job:Job={id:`tg-${update.update_id}`,userId:user,chatId:chat.id,topic:repeat?base!.topic:text,mode:repeat?'again':'new',stage:'moderate',createdAt:new Date().toISOString(),...(repeat?{sourceJobId:base!.id,exclusions:exclusionsFrom(base!.research!,base!.images)}:{})};
  const result=await this.store.begin(job);
  if(result==='limit'){await this.telegram.text(chat.id,await this.store.rerollsUsed(user)>=1?'Бесплатный лимит исчерпан: две темы и одна дополнительная подборка. Платный доступ скоро появится.':LIMIT_MESSAGE);return;}
  if(result==='reroll_limit'){await this.telegram.text(chat.id,REROLL_LIMIT_MESSAGE);return;}
  if(result==='same_topic'){await this.telegram.text(chat.id,'Эта тема уже использована. Для повторной подборки нужна кнопка под сохранённым результатом (он доступен 24 часа). Можно выбрать другую тему, если лимит позволяет.');return;}
  if(result==='busy'){await this.telegram.text(chat.id,'Уже готовлю ваш пост. Дождитесь результата, затем можно будет прислать новую тему или запросить другие мемы.');return;}
  if(result==='duplicate'){
   const existing=await this.store.get(job.id);
   if(existing&&!['done','failed','uncertain','sending'].includes(existing.stage))await this.queue.enqueue(existing);
   return;
  }
  await this.queue.enqueue(job);
  await this.store.editing(user,false);
  try{await this.telegram.text(chat.id,repeat?(legacy?'Вместо отдельных правок ищу другие мемы по той же теме и подготовлю новый текст с картинками.':'Ищу другие мемы по той же теме. Уже показанные мемы и картинки исключу. Подготовлю новый текст с картинками.'):'Тема принята. Ищу актуальные мемы — буду сообщать о ходе работы.');}catch{}
 }
}
