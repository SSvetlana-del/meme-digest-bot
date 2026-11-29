import type {Job} from './job.js';
export function imageCreditSummary(job:Job):string{
 const rows=(job.images??[]).map((a,i)=>`${i+1}. ${a.author.replace(/\s+/g,' ').slice(0,80)} — ${a.license.slice(0,60)}`);
 return `Изображения: ${rows.join('; ')}.\nИсточники и страницы изображений — по кнопке ниже.`;
}
export function sourceMessages(job:Job):string[]{
 const entries=[`Проверено: ${job.research?.checkedAt.slice(0,10)??'дата не указана'}.`,...(job.research?.sources??[]).map((s,i)=>`${i+1}. ${s.title.slice(0,180)}\n${s.url}`),job.images?.some(image=>image.contextual||!image.sourceImageId)?'В этом старом посте использованы тематические иллюстрации. /images проверит сохранённые источники и заменит картинки, если найдутся подтверждённые варианты. Текст останется прежним.':'Изображения взяты из материалов о соответствующих мемах. Лицензии указаны только когда их удалось подтвердить источником.',...(job.images??[]).map((a,i)=>`${i+1}. ${a.title.slice(0,120)}\n${a.author.slice(0,200)} — ${a.license}\n${a.sourceUrl}`)];
 const chunks:string[]=[];let current='Источники и авторы\n';
 for(const entry of entries){if(entry.length>3800)continue;if((current+entry).length>3900){chunks.push(current.trim());current='Продолжение\n';}current+='\n'+entry+'\n';}
 if(current.trim())chunks.push(current.trim());return chunks;
}
