import { Store } from '../src/store.js';
const [id,outcome]=process.argv.slice(2);
async function main(){
 if(!id||!/^tg-\d+$/.test(id)||!['sent','not-sent'].includes(outcome??''))throw new Error('Usage: npm run jobs:resolve -- tg-123 sent|not-sent');
 const store=new Store();const job=await store.get(id);
 if(!job||!['sending','uncertain'].includes(job.stage))throw new Error('Job is not awaiting reconciliation');
 if(outcome==='sent')await store.complete(job);else await store.fail(job);
 console.log('Job reconciled. No Telegram message was resent.');
}
main().catch(()=>{console.error('Reconciliation failed; check job ID and state.');process.exitCode=1;});
