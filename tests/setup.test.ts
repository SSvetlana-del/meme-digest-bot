import {it,expect,vi} from 'vitest';
import {registerWebhook} from '../src/webhook-setup.js';
const env={TELEGRAM_BOT_TOKEN:'123:test',TELEGRAM_WEBHOOK_SECRET:'a'.repeat(40),APP_URL:'https://bot.example'};
it('registers and verifies webhook using server-side credentials',async()=>{
 const request=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ok:true,result:{username:'test_bot'}})).mockResolvedValueOnce(Response.json({ok:true,result:true})).mockResolvedValueOnce(Response.json({ok:true,result:{url:'https://bot.example/api/webhook',pending_update_count:0}}));
 expect(await registerWebhook(env,request)).toEqual({botUrl:'https://t.me/test_bot',pendingUpdates:0});
 const body=JSON.parse(request.mock.calls[1]![1]!.body as string);
 expect(body.secret_token).toBe(env.TELEGRAM_WEBHOOK_SECRET);expect(body.allowed_updates).toEqual(['message','callback_query']);expect(body.drop_pending_updates).toBe(false);
});
it('does not register a webhook after invalid bot credentials',async()=>{
 const request=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ok:false},{status:401}));
 await expect(registerWebhook(env,request)).rejects.toThrow('TELEGRAM_BOT_TOKEN');expect(request).toHaveBeenCalledTimes(1);
});
it('does not report success if Telegram retains a different webhook',async()=>{
 const request=vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ok:true,result:{username:'test_bot'}})).mockResolvedValueOnce(Response.json({ok:true,result:true})).mockResolvedValueOnce(Response.json({ok:true,result:{url:'https://other.example'}}));
 await expect(registerWebhook(env,request)).rejects.toThrow('не совпал');
});
