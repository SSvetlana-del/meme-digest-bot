export interface Source {
  id: string;
  title: string;
  url: string;
  publishedAt: string;
  accessedAt: string;
  excerpt: string;
}
export interface MemeFact {
  name: string;
  summary: string;
  origin: string;
  usage: string;
  joke?: string;
  imageKeywords: string[];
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
}
export class ResearchUnavailableError extends Error {
  constructor(message = 'Не удалось подтвердить мемы по этой теме. Попробуйте более широкую тему или уточните ее.') {
    super(message);
    this.name = 'ResearchUnavailableError';
  }
}
