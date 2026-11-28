import {it,expect} from 'vitest';
import {gigaFailure,failureDetails,networkCode,ServiceError} from '../src/errors.js';
it('distinguishes key rejection, certificate failures and timeouts without raw errors',()=>{
 expect(gigaFailure('oauth',401).code).toBe('GIGA_OAUTH_HTTP_401');
 expect(gigaFailure('completion',403).code).toBe('GIGA_COMPLETION_HTTP_403');
 expect(networkCode({cause:{code:'CERT_HAS_EXPIRED'}})).toBe('TLS_ERROR');
 expect(networkCode({name:'TimeoutError'})).toBe('TIMEOUT');
 expect(gigaFailure('oauth',undefined,{cause:{code:'ENOENT'}}).code).toBe('GIGA_OAUTH_CA_FILE_MISSING');
});
it('does not echo provider bodies, URLs, keys or arbitrary messages to users',()=>{
 const secret='DO-NOT-LEAK-SECRET';
 expect(JSON.stringify(failureDetails(new Error(secret),'moderate'))).not.toContain(secret);
 expect(JSON.stringify(gigaFailure('oauth',undefined,{message:secret}))).not.toContain(secret);
 expect(failureDetails(new ServiceError('GIGA_INVALID_JSON','Некорректный ответ'),'moderate').code).toBe('GIGA_INVALID_JSON');
});
