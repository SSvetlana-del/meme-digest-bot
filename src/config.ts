import { z } from 'zod';
const schema = z.object({
 TELEGRAM_BOT_TOKEN:z.string().regex(/^\d+:[\w-]+$/),
 TELEGRAM_WEBHOOK_SECRET:z.string().regex(/^[A-Za-z0-9_-]{32,256}$/),
 APP_URL:z.string().url().refine(x=>new URL(x).protocol==='https:'),
 UPSTASH_REDIS_REST_URL:z.string().url(), UPSTASH_REDIS_REST_TOKEN:z.string().min(1),
 QSTASH_TOKEN:z.string().min(1), QSTASH_CURRENT_SIGNING_KEY:z.string().min(1),QSTASH_NEXT_SIGNING_KEY:z.string().min(1),
});
export function config(){return schema.parse(process.env);}
export const RETENTION_SECONDS=86400;
