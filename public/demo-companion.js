(()=>{"use strict";
const $=id=>document.getElementById(id);
const form=$("chatForm"),input=$("message"),chat=$("chat"),send=$("send"),status=$("status");
let characterId="rina",busy=false;
const greetings={
 ario:"سلام! آریو اینجاست. امروز چه موضوعی رو می‌خوای بررسی کنیم؟",
 rina:"سلام دوست خوبم! رینا اینجاست. حالت چطوره؟ دوست داری درباره چی صحبت کنیم؟"
};
function addBubble(kind,value){
 const node=document.createElement("div");
 node.className="bubble "+kind;
 node.textContent=value;
 chat.append(node);
 chat.scrollTop=chat.scrollHeight;
}
function selectCharacter(next){
 if(next!=="ario"&&next!=="rina")return;
 characterId=next;
 document.querySelectorAll("[data-character]").forEach(button=>{
  button.setAttribute("aria-pressed",String(button.dataset.character===characterId));
 });
 chat.replaceChildren();
 addBubble("assistant",greetings[characterId]);
 status.textContent=characterId==="ario"?"هم‌صحبت فعلی: آریو":"هم‌صحبت فعلی: رینا";
}
document.querySelectorAll("[data-character]").forEach(button=>button.addEventListener("click",()=>selectCharacter(button.dataset.character)));
form.addEventListener("submit",async event=>{
 event.preventDefault();
 if(busy)return;
 const message=input.value.trim();
 if(!message)return;
 busy=true;send.disabled=true;status.textContent="در حال آماده‌کردن پاسخ...";
 addBubble("user",message);input.value="";
 try{
  const response=await fetch("/demo/api/companion/turn",{
   method:"POST",
   headers:{"Content-Type":"application/json"},
   credentials:"same-origin",
   body:JSON.stringify({characterId,message})
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(response.status===429?"درخواست‌ها کمی زیاد شده‌اند؛ چند دقیقه دیگر دوباره امتحان کن.":"پاسخ دریافت نشد. دوباره تلاش کن.");
  addBubble("assistant",result.reply||"فعلاً پاسخی آماده نیست.");
  status.textContent="پاسخ از موتور محلی RINOVYX";
 }catch(error){
  addBubble("assistant",error instanceof Error?error.message:"ارتباط با نسخه آزمایشی برقرار نشد.");
  status.textContent="خطا در دریافت پاسخ";
 }finally{
  busy=false;send.disabled=false;input.focus();
 }
});
selectCharacter("rina");
})();