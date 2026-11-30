import { it,vi,expect } from 'vitest';
const {publish}=vi.hoisted(()=>({publish:vi.fn(async(_input:unknown)=>({messageId:'1'}))}));
vi.mock('@upstash/qstash',()=>({Client:class {publish=publish;}}));
import { Queue } from '../src/queue.js';
import type { Job } from '../src/job.js';
it('publishes durable signed work with raw body, compatible deduplication ID and timeout',async()=>{
 vi.stubEnv('TELEGRAM_BOT_TOKEN','123:abc');vi.stubEnv('TELEGRAM_WEBHOOK_SECRET','a'.repeat(32));vi.stubEnv('APP_URL','https://bot.example');
 vi.stubEnv('UPSTASH_REDIS_REST_URL','https://redis.example');vi.stubEnv('UPSTASH_REDIS_REST_TOKEN','test');
 for(const key of ['QSTASH_TOKEN','QSTASH_CURRENT_SIGNING_KEY','QSTASH_NEXT_SIGNING_KEY'])vi.stubEnv(key,'test');
 await new Queue().enqueue({id:'tg-1',stage:'research'} as Job);
 expect(publish).toHaveBeenCalledWith(expect.objectContaining({url:'https://bot.example/api/worker',body:'{"jobId":"tg-1"}',headers:{'Content-Type':'text/plain'},deduplicationId:'tg-1-research-0-0',timeout:300,retryDelay:'320000'}));
 await new Queue().enqueue({id:'tg-1',stage:'inspect',inspectionIndex:1} as Job);await new Queue().enqueue({id:'tg-1',stage:'inspect',inspectionIndex:2} as Job);
 expect(publish.mock.calls.slice(-2).map(call=>(call[0] as {deduplicationId:string}).deduplicationId)).toEqual(['tg-1-inspect-1-0','tg-1-inspect-2-0']);
 await new Queue().enqueue({id:'tg-1',stage:'research',inspectionIndex:2,inspectionFallback:true} as Job);
 expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({deduplicationId:'tg-1-research-2-1'}));
 vi.unstubAllEnvs();
});
