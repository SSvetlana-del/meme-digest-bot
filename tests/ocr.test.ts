import {beforeEach,afterEach,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({createWorker:vi.fn(),copyFile:vi.fn(),mkdir:vi.fn(),setParameters:vi.fn(),recognize:vi.fn(),terminate:vi.fn()}));
vi.mock('tesseract.js',()=>({createWorker:mocks.createWorker,OEM:{LSTM_ONLY:1},PSM:{SPARSE_TEXT:'11'}}));
vi.mock('node:fs/promises',()=>({copyFile:mocks.copyFile,mkdir:mocks.mkdir}));
beforeEach(()=>{vi.resetModules();vi.resetAllMocks();mocks.copyFile.mockResolvedValue(undefined);mocks.mkdir.mockResolvedValue(undefined);mocks.setParameters.mockResolvedValue({});mocks.terminate.mockResolvedValue({});mocks.recognize.mockResolvedValue({data:{text:'Мы вам перезвоним',confidence:90,blocks:null}});mocks.createWorker.mockResolvedValue({setParameters:mocks.setParameters,recognize:mocks.recognize,terminate:mocks.terminate});});
afterEach(()=>vi.useRealTimers());
it('uses local Russian and English language files and always releases the worker',async()=>{
 const {readImageText}=await import('../src/ocr.js');expect(await readImageText(new Uint8Array([1,2]))).toEqual({text:'Мы вам перезвоним',confidence:90});
 expect(mocks.copyFile).toHaveBeenCalledTimes(2);expect(mocks.createWorker).toHaveBeenCalledWith('eng+rus',1,expect.objectContaining({langPath:expect.not.stringMatching(/^https?:/),cacheMethod:'none'}));expect(mocks.terminate).toHaveBeenCalledTimes(1);
});
it('filters background noise and preserves good text lines',async()=>{
 mocks.recognize.mockResolvedValue({data:{text:'noise',confidence:30,blocks:[{paragraphs:[{lines:[{text:'* #',confidence:98},{text:'Мы вам перезвоним',confidence:90}]}]}]}});
 const {readImageText}=await import('../src/ocr.js');expect(await readImageText(new Uint8Array([1]))).toEqual({text:'Мы вам перезвоним',confidence:90});
});
it('preserves a separately printed negation so recognition cannot reverse the meaning',async()=>{
 mocks.recognize.mockResolvedValue({data:{text:'НЕ\nМы вам перезвоним',confidence:80,blocks:[{paragraphs:[{lines:[{text:'НЕ',confidence:85},{text:'Мы вам перезвоним',confidence:90}]}]}]}});
 const {readImageText}=await import('../src/ocr.js');expect((await readImageText(new Uint8Array([1])))?.text).toBe('НЕ\nМы вам перезвоним');
});
it('rejects low-confidence text and unreadable image input',async()=>{
 const {readImageText}=await import('../src/ocr.js');mocks.recognize.mockResolvedValueOnce({data:{text:'Это очень ненадёжный текст',confidence:12,blocks:null}});expect(await readImageText(new Uint8Array([1]))).toBeNull();mocks.recognize.mockRejectedValueOnce(new Error('invalid image'));expect(await readImageText(new Uint8Array([1]))).toBeNull();expect(mocks.terminate).toHaveBeenCalledTimes(2);
});
it('bounds recognition and terminates a stalled worker',async()=>{
 vi.useFakeTimers();mocks.recognize.mockImplementation(()=>new Promise(()=>{}));const {readImageText}=await import('../src/ocr.js');const result=readImageText(new Uint8Array([1]));await vi.advanceTimersByTimeAsync(30001);expect(await result).toBeNull();expect(mocks.terminate).toHaveBeenCalledTimes(1);
});
it('reports missing packaged assets rather than pretending there are no memes',async()=>{
 mocks.copyFile.mockRejectedValueOnce(new Error('missing bundled language file'));const {readImageText}=await import('../src/ocr.js');await expect(readImageText(new Uint8Array([1]))).rejects.toMatchObject({code:'OCR_ASSETS_MISSING'});expect(mocks.createWorker).not.toHaveBeenCalled();
});
