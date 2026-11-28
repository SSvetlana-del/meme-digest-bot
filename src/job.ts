import type { Research, ImageAsset } from './types.js';
export type Stage='moderate'|'research'|'write'|'images'|'deliver'|'sending'|'done'|'failed'|'uncertain';
export interface Job {
 id:string;userId:number;chatId:number;topic:string;mode:'new'|'edit';stage:Stage;createdAt:string;
 revision?:string;previousPost?:string;research?:Research;post?:string;images?:ImageAsset[];
 messageIds?:number[];error?:string;
}
