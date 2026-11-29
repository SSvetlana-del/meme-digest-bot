import type {CheerioAPI} from 'cheerio';
import type {SourceImage} from './types.js';
/** Parse inert publisher article data, never executable scripts or recommendations/comments. */
export function embeddedArticleImages($:CheerioAPI,pageURL:string):SourceImage[]{
 const slug=new URL(pageURL).pathname.split('/').filter(Boolean).at(-1);
 const result:SourceImage[]=[];const seen=new Set<string>();
 $('script[type="application/json"]').each((_,el)=>{
  const text=$(el).text();if(text.length>300000)return;
  let data;try{data=JSON.parse(text);}catch{return;}
  if(!data||data.slug!==slug||!Array.isArray(data.content))return;
  let visited=0;
  function walk(nodes:unknown[],depth:number){
   if(depth>20)return;
   for(const value of nodes){
    if(++visited>1000)return;
    if(!value||typeof value!=='object')continue;
    const node=value as Record<string,unknown>;
    if(node.kind==='feature'&&node.name==='faceoff-battle'){
     const config=node.config as {contestantsType?:string;contestants?:{contentUrl?:unknown;title?:unknown}[]}|undefined;
     if(config?.contestantsType!=='imgWithTitle'||!Array.isArray(config.contestants))continue;
     for(const item of config.contestants.slice(0,32)){
      if(typeof item.contentUrl!=='string'||seen.has(item.contentUrl))continue;
      let url:URL;try{url=new URL(item.contentUrl,pageURL);}catch{continue;}
      if(url.protocol!=='https:'||url.username||url.password)continue;
      const title=typeof item.title==='string'?item.title.slice(0,180):`Мем из подборки №${result.length+1}`;
      result.push({id:`img${result.length+1}`,url:url.href,title,context:title,sourceUrl:pageURL,author:'Не указан',license:'Не указана',needsVisualAnalysis:true});seen.add(item.contentUrl);
     }
    }else if(Array.isArray(node.children))walk(node.children,depth+1);
   }
  }
  walk(data.content,0);
 });
 return result.slice(0,16);
}
