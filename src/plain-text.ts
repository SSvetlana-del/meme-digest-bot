/** Telegram captions use plain text, including captions copied from older drafts. */
export function cleanEditorialText(post:string):string{
 return post.replace(/\\([*#])/g,'$1')
  .replace(/^[\t ]*#{2,6}[\t ]*/gm,'').replace(/^[\t ]*#[\t ]+/gm,'')
  .replace(/\*{2,}/g,'')
  .replace(/^\s*(?:Что происходит|В ч[её]м шутка|Когда используют|Как используют)\s*:\s*$/gmi,'')
  .replace(/\n{3,}/g,'\n\n').trim();
}
