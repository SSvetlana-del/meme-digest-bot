export interface SourceImage {
  id:string;url:string;title:string;context:string;sourceUrl:string;author:string;license:string;
  needsVisualAnalysis?:boolean;visualReview?:'accepted'|'rejected'|'unavailable';
}
export interface PreparedResearch {topic:string;checkedAt:string;sources:Source[]}
export interface Source {
  id: string;
  title: string;
  url: string;
  publishedAt: string;
  accessedAt: string;
  excerpt: string;
  images?:SourceImage[];
}
export interface MemeFact {
  name: string;
  summary: string;
  origin: string;
  usage: string;
  joke?: string;
  imageKeywords: string[];
  imageIds?:string[];
  sourceIds: string[];
}
export interface Research {
  topic: string;
  checkedAt: string;
  memes: [MemeFact] | [MemeFact, MemeFact];
  sources: Source[];
}
export interface ImageAsset {
  url: string;
  sourceUrl: string;
  title: string;
  author: string;
  license: string;
  /** True: licensed illustration, not a verified original meme. */
  contextual: boolean;
  sourceImageId?:string;
  memeName?:string;
}
export interface ImageEditOptions {previousImages:ImageAsset[]}
export interface ResearchExclusions {memeNames:string[];imageUrls:string[];imageSourceUrls:string[]}
export type ResearchProgress=(message:string)=>Promise<void>;
export class ResearchUnavailableError extends Error {
  constructor(message = 'Не удалось подтвердить мемы по этой теме. Попробуйте более широкую тему или уточните ее.') {
    super(message);
    this.name = 'ResearchUnavailableError';
  }
}
