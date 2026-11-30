import type { Research, ImageAsset, ResearchExclusions,PreparedResearch } from './types.js';
import type {EditKind} from './edit-intent.js';
import type {FailureDiagnostics} from './errors.js';
export type Stage='moderate'|'prepare'|'inspect'|'research'|'write'|'images'|'deliver'|'sending'|'done'|'failed'|'uncertain';
export interface Job {
 id:string;userId:number;chatId:number;topic:string;mode:'new'|'edit'|'again';stage:Stage;createdAt:string;
 revision?:string;previousPost?:string;research?:Research;post?:string;images?:ImageAsset[];
 editKind?:EditKind;
 exclusions?:ResearchExclusions;sourceJobId?:string;
 preparedResearch?:PreparedResearch;inspectionIndex?:number;inspectionFallback?:boolean;inspectionFormatFailures?:number;inspectionDiagnostics?:FailureDiagnostics;
 messageIds?:number[];error?:string;
 errorDiagnostics?:FailureDiagnostics;failedStage?:Stage;
}
