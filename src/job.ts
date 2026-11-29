import type { Research, ImageAsset } from './types.js';
import type {EditKind} from './edit-intent.js';
export type Stage='moderate'|'research'|'write'|'images'|'deliver'|'sending'|'done'|'failed'|'uncertain';
export interface Job {
 id:string;userId:number;chatId:number;topic:string;mode:'new'|'edit';stage:Stage;createdAt:string;
 revision?:string;previousPost?:string;research?:Research;post?:string;images?:ImageAsset[];
 editKind?:EditKind;
 messageIds?:number[];error?:string;
}
