import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { rootCertificates } from 'node:tls';
import { Agent, EnvHttpProxyAgent, fetch as secureFetch, type Dispatcher } from 'undici';
import { z } from 'zod';
import { gigaFailure,ServiceError } from './errors.js';

let cachedToken: { token: string; until: number } | undefined;
let dispatcher: Dispatcher | undefined;
function transport() {
  if (!dispatcher) {
    const extra = process.env.GIGACHAT_CA_BASE64
      ? Buffer.from(process.env.GIGACHAT_CA_BASE64, 'base64').toString('utf8')
      : process.env.GIGACHAT_CA_FILE ? readFileSync(process.env.GIGACHAT_CA_FILE, 'utf8') : readFileSync(new URL('../certs/russian_trusted_root_ca.pem', import.meta.url), 'utf8');
    const inherited = process.env.NODE_EXTRA_CA_CERTS ? readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8') : '';
    const ca = [...rootCertificates, ...(inherited ? [inherited] : []), ...(extra ? [extra] : [])];
    dispatcher = process.env.HTTPS_PROXY || process.env.HTTP_PROXY
      ? new EnvHttpProxyAgent({ requestTls: { ca }, proxyTls: { ca } })
      : new Agent({ connect: { ca } });
  }
  return dispatcher;
}
async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.until > Date.now() + 60_000) return cachedToken.token;
  const credentials = process.env.GIGACHAT_CREDENTIALS;
  if (!credentials?.trim()) throw new ServiceError('GIGA_MISSING_CREDENTIALS','Не заполнена GIGACHAT_CREDENTIALS в Vercel.');
  if (/^Basic\s/i.test(credentials.trim())) throw new ServiceError('GIGA_KEY_PREFIX','Удалите префикс Basic из GIGACHAT_CREDENTIALS в Vercel и выполните Redeploy.');
  let response;
  try { response = await secureFetch('https://ngw.devices.sberbank.ru:9443/api/v2/oauth', {
    method: 'POST', dispatcher: transport(), signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Basic ${credentials.trim()}`, RqUID: randomUUID(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ scope: process.env.GIGACHAT_SCOPE || 'GIGACHAT_API_PERS' }).toString(),
  }); } catch(error) { throw gigaFailure('oauth',undefined,error); }
  if (!response.ok) { await response.body?.cancel(); throw gigaFailure('oauth',response.status); }
  const parsed = z.object({ access_token: z.string(), expires_at: z.number() }).parse(await response.json());
  cachedToken = { token: parsed.access_token, until: parsed.expires_at };
  return parsed.access_token;
}
export async function gigaText(system: string, input: unknown): Promise<string> {
  const token = await accessToken();
  let response;
  try { response = await secureFetch('https://api.giga.chat/v1/chat/completions', {
    method: 'POST', dispatcher: transport(), signal: AbortSignal.timeout(35_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.GIGACHAT_MODEL || 'GigaChat', temperature: 0.15, max_tokens: 2500,
      messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(input) }] }),
  }); } catch(error) { throw gigaFailure('completion',undefined,error); }
  if (!response.ok) { await response.body?.cancel(); if(response.status===401)cachedToken=undefined; throw gigaFailure('completion',response.status); }
  const result = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) }).parse(await response.json());
  return result.choices[0]!.message.content.trim();
}
export async function gigaJSON<T>(system: string, input: unknown, schema: z.ZodType<T>): Promise<T> {
  const format = JSON.stringify(z.toJSONSchema(schema));
  for (let attempt=0;attempt<2;attempt++) {
    const text = await gigaText(system + '\nВерни только корректный JSON, без markdown. Формат ответа задается JSON Schema: '+format+(attempt?'\nПредыдущий ответ не соответствовал формату. Исправь только структуру, не выдумывай факты.':''), input);
    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    try { return schema.parse(JSON.parse(cleaned)); } catch { /* One bounded format repair, never fail open. */ }
  }
  throw new ServiceError('GIGA_INVALID_JSON','Гигачат дважды вернул ответ в неподходящем формате. Попробуйте позже.');
}
