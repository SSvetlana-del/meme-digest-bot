export interface FailureDiagnostics {task:string;reason:string;issues:{code:string;path:string;received?:string}[];selection?:{sources:number;candidates:number;eligible:number;accepted:number;rejected:number;unavailable:number;pending:number}}
export class ServiceError extends Error {
 constructor(public code:string,public hint:string,public diagnostics?:FailureDiagnostics){super(hint);this.name='ServiceError';}
}
export function networkCode(error:unknown):string {
 const seen=new Set<unknown>();let current=error;
 while(current&&typeof current==='object'&&!seen.has(current)){
  seen.add(current);const e=current as {code?:string;name?:string;cause?:unknown};
  if(e.code==='ENOENT')return 'CA_FILE_MISSING';
  if(e.code&&/CERT|TLS|SSL|ISSUER|SELF_SIGNED/.test(e.code))return 'TLS_ERROR';
  if(e.name==='TimeoutError'||e.name==='AbortError'||e.code&&/TIMEOUT|TIMEDOUT/.test(e.code))return 'TIMEOUT';
  if(e.code==='ENOTFOUND'||e.code==='EAI_AGAIN')return 'DNS_ERROR';
  current=e.cause;
 }
 return 'NETWORK_ERROR';
}
export function gigaFailure(phase:'oauth'|'completion',status?:number,error?:unknown):ServiceError {
 const code=`GIGA_${phase.toUpperCase()}_${status?`HTTP_${status}`:networkCode(error)}`;
 let hint='Не удалось связаться с Гигачатом. Повторите позже.';
 if(status===401)hint=phase==='oauth'?'Гигачат не принял ключ авторизации. Проверьте GIGACHAT_CREDENTIALS: нужен ключ API без префикса Basic, не временный access_token.':'Гигачат не принял токен доступа. Проверьте ключ и GIGACHAT_SCOPE.';
 else if(status===402||status===429)hint='Гигачат сообщил об ограничении запросов или баланса. Проверьте доступный пакет API в личном кабинете.';
 else if(status===403)hint='Гигачат запретил доступ. Проверьте, что GIGACHAT_SCOPE соответствует вашему ключу и доступ к API активен.';
 else if(status===404)hint='Гигачат вернул 404: адрес API или модель недоступны. Нужна проверка совместимого адреса и списка моделей.';
 else if(status===400||status===422)hint='Гигачат отклонил формат запроса. Нужна проверка параметров API.';
 else if(!status){
  const reason=networkCode(error);
  if(reason==='CA_FILE_MISSING')hint='На сервере не найден сертификат Гигачата. Требуется исправление сборки.';
  else if(reason==='TLS_ERROR')hint='Не прошла проверка сертификата Гигачата. Требуется проверка TLS-настроек сервера.';
  else if(reason==='TIMEOUT')hint='Гигачат не ответил за отведенное время. Попробуйте позже.';
 }
 return new ServiceError(code,hint);
}
export function failureDetails(error:unknown,stage:string):{code:string;hint:string}{
 if(error instanceof Error&&error.name==='SourceSearchError'){
  const phase=(error as Error&{phase?:string}).phase;
  return {code:phase==='search'?'RESEARCH_SEARCH_UNAVAILABLE':'RESEARCH_ARTICLES_UNAVAILABLE',hint:phase==='search'?'Поисковые сервисы временно недоступны. Попробуйте позже.':'Публикации найдены, но не удалось получить достаточно свежего проверяемого текста. Попробуйте позже или другую тему.'};
 }
 if(error instanceof ServiceError)return {code:error.code,hint:error.hint};
 if(error instanceof Error&&error.message==='GigaChat returned an invalid structured answer')return {code:'GIGA_INVALID_JSON',hint:'Гигачат вернул ответ в неподходящем формате. Попробуйте повторить запрос.'};
 if(error instanceof Error&&error.name==='ResearchUnavailableError')return {code:`${stage.toUpperCase()}_INSUFFICIENT_EVIDENCE`,hint:stage==='images'?'Не нашлись две подходящие картинки в открытой библиотеке. Попробуйте другую тему.':'Недостаточно подтвержденных сведений для обзора. Попробуйте более широкую тему.'};
 return {code:`${stage.toUpperCase()}_FAILED`,hint:stage==='moderate'?'Не удалось проверить тему из-за технической ошибки. Это не означает, что тема запрещена.':'Не удалось завершить этот этап. Попробуйте позже.'};
}
