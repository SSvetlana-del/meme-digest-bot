import {afterEach,it,expect,vi} from 'vitest';
import {Telegram} from '../src/telegram.js';
function env(){
 vi.stubEnv('TELEGRAM_BOT_TOKEN','123:test');vi.stubEnv('TELEGRAM_WEBHOOK_SECRET','a'.repeat(40));vi.stubEnv('APP_URL','https://bot.example');vi.stubEnv('UPSTASH_REDIS_REST_URL','https://redis.example');
 for(const key of ['UPSTASH_REDIS_REST_TOKEN','QSTASH_TOKEN','QSTASH_CURRENT_SIGNING_KEY','QSTASH_NEXT_SIGNING_KEY'])vi.stubEnv(key,'test');
}
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
it('sends a single shared album caption so Telegram displays the editorial post',async()=>{
 env();const request=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true,result:[{message_id:1},{message_id:2}]}));vi.stubGlobal('fetch',request);
 const post='Котенок-рыцарь\nМаленький герой готов к большому испытанию.';
 await new Telegram().album(42,post,[{bytes:new Uint8Array([1]),contentType:'image/png'},{bytes:new Uint8Array([2]),contentType:'image/png'}]);
 const form=request.mock.calls[0]![1]!.body as FormData;const media=JSON.parse(String(form.get('media')));
 expect(media).toHaveLength(2);expect(media[0].caption).toBe(post);expect(media[1]).not.toHaveProperty('caption');
 expect(media.filter((m:{caption?:string})=>m.caption)).toHaveLength(1);
});
it('attaches sources to this result through a button rather than inserting raw URLs into the post',async()=>{
 env();const request=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true,result:{}}));vi.stubGlobal('fetch',request);
 await new Telegram().text(42,'Иллюстрации: автор — CC BY 2.0','tg-123');
 const data=JSON.parse(request.mock.calls[0]![1]!.body as string);
 expect(data.reply_markup.inline_keyboard.flat()).toContainEqual({text:'Источники и авторы',callback_data:'sources:tg-123'});
 expect(data.reply_markup.inline_keyboard.flat()).toContainEqual({text:'Другие мемы на эту тему',callback_data:'again:tg-123'});
 expect(JSON.stringify(data.reply_markup)).not.toContain('Изменить текст');
 expect(JSON.stringify(data.reply_markup)).not.toContain('Заменить картинки');
});
it('strips headings and escaped bold markers from legacy captions at the final Telegram boundary',async()=>{
 env();const request=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true,result:[{message_id:1},{message_id:2}]}));vi.stubGlobal('fetch',request);
 await new Telegram().album(42,'## PHP vs Banana\n\\*\\*Банан\\*\\* и метод __private.\n#PHP #Мемы #IT',[{bytes:new Uint8Array([1]),contentType:'image/png'},{bytes:new Uint8Array([2]),contentType:'image/png'}]);
 const form=request.mock.calls[0]![1]!.body as FormData;const caption=JSON.parse(String(form.get('media')))[0].caption;
 expect(caption).toBe('PHP vs Banana\nБанан и метод __private.\n#PHP #Мемы #IT');
});
it('edits the existing caption as plain text without creating a new album',async()=>{
 env();const request=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true,result:{}}));vi.stubGlobal('fetch',request);
 await new Telegram().caption(42,101,'## Заголовок\n**Объяснение**\n#мемы');
 expect(request).toHaveBeenCalledTimes(1);expect(request.mock.calls[0]![0]).toMatch(/\/editMessageCaption$/);
 expect(JSON.parse(request.mock.calls[0]![1]!.body as string)).toEqual({chat_id:42,message_id:101,caption:'Заголовок\nОбъяснение\n#мемы'});
});
it('gives a cleaned legacy caption the new bound reroll button',async()=>{
 env();const request=vi.fn<typeof fetch>().mockResolvedValue(Response.json({ok:true,result:{}}));vi.stubGlobal('fetch',request);
 await new Telegram().caption(42,101,'## Заголовок','tg-123');
 const body=JSON.parse(request.mock.calls[0]![1]!.body as string);
 expect(body.reply_markup.inline_keyboard.flat()).toContainEqual({text:'Другие мемы на эту тему',callback_data:'again:tg-123'});
});
