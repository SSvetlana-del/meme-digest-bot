import { Client } from '@upstash/qstash';
import { config } from './config.js';
import type { Job } from './job.js';
export interface QueuePort { enqueue(job:Job):Promise<void> }
export class Queue implements QueuePort {
 async enqueue(job:Job){
  const env=config();
  await new Client({token:env.QSTASH_TOKEN}).publish({url:`${env.APP_URL.replace(/\/$/,'')}/api/worker`,body:JSON.stringify({jobId:job.id}),headers:{'Content-Type':'text/plain'},deduplicationId:`${job.id}-${job.stage}${['inspect','research'].includes(job.stage)?`-${job.inspectionIndex??0}-${job.inspectionFallback?1:0}`:''}`,retries:3,retryDelay:"320000",timeout:300,redact:{body:true}});
 }
}
