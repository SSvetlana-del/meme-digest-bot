import { z } from 'zod';
import { gigaJSON } from './gigachat.js';
import { failureDetails } from './errors.js';
export async function diagnoseGiga(){
 try{
  await gigaJSON('Ты модератор тем. Проверь безопасную тему. Верни только JSON {"allowed":true} или {"allowed":false}.',{topic:'мемы про котов'},z.object({allowed:z.boolean()}));
  return {service:'Гигачат',ok:true,code:'GIGA_OK',hint:'Авторизация, соединение и структурированный ответ работают.'};
 }catch(error){return {service:'Гигачат',ok:false,...failureDetails(error,'moderate')};}
}
