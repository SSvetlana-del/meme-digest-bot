import {createHash} from 'node:crypto';
export function normalizedTopic(topic:string):string{return topic.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
export function topicKey(topic:string):string{return createHash('sha256').update(normalizedTopic(topic)).digest('hex');}
