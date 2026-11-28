import { Store } from './store.js';
import { Queue } from './queue.js';
import { Telegram } from './telegram.js';
import { Bot } from './bot.js';
import { Orchestrator } from './orchestrator.js';
import * as agents from './agents.js';
export function runtime(){
 const store=new Store(),queue=new Queue(),telegram=new Telegram();
 return {bot:new Bot(store,queue,telegram),worker:new Orchestrator(store,queue,telegram,agents),telegram};
}
