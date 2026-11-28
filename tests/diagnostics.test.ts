import {it,expect,vi} from 'vitest';
vi.mock('../src/gigachat.js',()=>({gigaJSON:vi.fn()}));
import {gigaJSON} from '../src/gigachat.js';
import {diagnoseGiga} from '../src/diagnostics.js';
import {ServiceError} from '../src/errors.js';
it('reports a real successful model call rather than just checking variable presence',async()=>{
 vi.mocked(gigaJSON).mockResolvedValueOnce({allowed:true});
 expect(await diagnoseGiga()).toMatchObject({ok:true,code:'GIGA_OK'});expect(gigaJSON).toHaveBeenCalled();
});
it('returns a safe actionable diagnostic for invalid OAuth credentials',async()=>{
 vi.mocked(gigaJSON).mockRejectedValueOnce(new ServiceError('GIGA_OAUTH_HTTP_401','Проверьте ключ авторизации.'));
 expect(await diagnoseGiga()).toEqual({service:'Гигачат',ok:false,code:'GIGA_OAUTH_HTTP_401',hint:'Проверьте ключ авторизации.'});
});
