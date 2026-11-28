const form=document.getElementById('setup-form');
const input=document.getElementById('secret');
const button=document.getElementById('submit');
const result=document.getElementById('result');
const link=document.getElementById('bot-link');
form.addEventListener('submit',async event=>{
 event.preventDefault();button.disabled=true;link.hidden=true;result.textContent='Проверяю Redis и подключаю Telegram…';
 const secret=input.value.trim();input.value='';
 try{
  const response=await fetch('/api/setup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret}),credentials:'same-origin'});
  const data=await response.json();
  if(!response.ok||!data.ok){result.textContent=data.error||'Не удалось подключиться. Повторите позже.';return;}
  result.textContent='Telegram подключен. Откройте бота, нажмите Start и отправьте тему. Первое исследование может занять несколько минут.';
  if(/^https:\/\/t\.me\/[A-Za-z0-9_]+$/.test(data.botUrl)){link.href=data.botUrl;link.hidden=false;}
 }catch{result.textContent='Сервер не ответил. Проверьте статус деплоя и повторите подключение.';}
 finally{button.disabled=false;}
});
