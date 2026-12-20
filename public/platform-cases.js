(()=>{"use strict";
const $=id=>document.getElementById(id);
let queue=[],selectedId=null,detailRequest=0,queueRequest=0,notificationRequest=0,notificationBusy=false,notificationCsrfToken=null;
const labels={
  complaint:"شکایت مشتری",delivery_issue:"مشکل در تحویل",open:"باز",responded:"پاسخ داده‌شده",
  closed:"بسته‌شده",buyer:"خریدار",seller:"فروشنده",platform:"پلتفرم",system:"سامانه",
  case_submitted:"ثبت پرونده",seller_responded:"پاسخ فروشنده",buyer_responded:"پاسخ خریدار",
  case_closed:"بسته‌شدن پرونده",delivery_objection:"اعتراض به تحویل",buyer_objection:"اعتراض خریدار",
  delivery_notice_recorded:"ثبت اعلام تحویل",buyer_confirmed:"تأیید خریدار",auto_confirmed:"تأیید خودکار"
};

function notificationDate(value){return date(value)}
function renderNotifications(items,unreadCount){
  const root=$("notification-list");root.replaceChildren();
  $("notification-count").textContent=new Intl.NumberFormat("fa-IR").format(Number(unreadCount)||0);
  if(!items.length){root.append(node("div","empty","اعلان تأیید خریدی برای نمایش وجود ندارد."));return}
  for(const item of items){
    const row=node("article","notification"+(item.readAt?"":" unread"));
    const main=node("div","notification-main");
    main.append(node("b","", "تأیید واریز بیعانه ثبت شد"));
    main.append(node("span","","فروشگاه: "+String(item.tenantId||"—")+" · سفارش: "+shortId(item.orderId)));
    main.append(node("span","","مبلغ بیعانه: "+new Intl.NumberFormat("fa-IR").format(Number(item.depositAmountMinorUnits)||0)+" واحد خرد "+String(item.currencyCode||"")));
    main.append(node("span","","زمان تأیید: "+notificationDate(item.verifiedAt)));
    row.append(main);
    if(!item.readAt){
      const button=node("button","notification-read","خواندم");
      button.type="button";button.addEventListener("click",()=>markNotificationRead(String(item.notificationId||""),button));
      row.append(button);
    }else row.append(node("span","notification-read","خوانده‌شده"));
    root.append(row);
  }
}
async function loadNotifications(){
  const sequence=++notificationRequest;
  $("notification-list").replaceChildren(node("div","empty","در حال دریافت اعلان‌ها…"));
  setStatus("notification-status","در حال دریافت اعلان‌های خرید…");
  try{
    const response=await fetch("/api/platform/purchase-notifications?limit=20",{method:"GET",credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
    const payload=await response.json().catch(()=>({}));
    if(response.status===401){location.assign("/auth/login");throw new Error("session_required")}
    if(!response.ok){const error=new Error(typeof payload.error==="string"?payload.error:"request_failed");error.status=response.status;throw error}
    if(sequence!==notificationRequest)return;
    const items=Array.isArray(payload.notifications)?payload.notifications:[];
    renderNotifications(items,payload.unreadCount);
    setStatus("notification-status",items.length+" اعلان اخیر دریافت شد.","success");
  }catch(error){
    if(sequence!==notificationRequest||error.message==="session_required")return;
    $("notification-list").replaceChildren(node("div","empty","اعلان‌ها در دسترس نیستند."));
    setStatus("notification-status",error.status===404?"مجوز مشاهده اعلان‌های پلتفرم برای این حساب فعال نیست.":"دریافت اعلان‌ها انجام نشد؛ اتصال را بررسی کنید.","error");
  }
}
async function markNotificationRead(id,button){
  if(notificationBusy||!id)return;
  notificationBusy=true;button.disabled=true;
  try{
    if(!notificationCsrfToken){
      const sessionResponse=await fetch("/auth/session",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
      const session=await sessionResponse.json().catch(()=>({}));
      if(!sessionResponse.ok||session.authenticated!==true||typeof session.csrfToken!=="string")throw new Error("session_required");
      notificationCsrfToken=session.csrfToken;
    }
    const response=await fetch("/api/platform/purchase-notifications/"+encodeURIComponent(id)+"/read",{
      method:"POST",credentials:"same-origin",cache:"no-store",
      headers:{Accept:"application/json","Content-Type":"application/json","x-infinyx-csrf":notificationCsrfToken},
      body:"{}"
    });
    const payload=await response.json().catch(()=>({}));
    if(response.status===401){location.assign("/auth/login");throw new Error("session_required")}
    if(!response.ok){const error=new Error(typeof payload.error==="string"?payload.error:"request_failed");error.status=response.status;throw error}
    await loadNotifications();
  }catch(error){
    if(error.message==="session_required")return;
    setStatus("notification-status",error.status===404?"این اعلان برای حساب فعلی در دسترس نیست.":"ثبت وضعیت خوانده‌شدن انجام نشد.","error");
    button.disabled=false;
  }finally{notificationBusy=false}
}
\nfunction node(tag,cls,value){const n=document.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=String(value);return n}
function setStatus(id,value,kind=""){const n=$(id);n.textContent=value;n.dataset.kind=kind}
function label(value){const key=String(value??"");return labels[key]||key||"—"}
function date(value){if(!value)return"—";const d=new Date(value);return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeStyle:"short",timeZone:"UTC"}).format(d)}
function shortId(value){const id=String(value??"");return id.length>18?id.slice(0,8)+"…"+id.slice(-6):id||"—"}
async function api(path){
  const response=await fetch("/api/platform/customer-cases"+path,{method:"GET",credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
  const payload=await response.json().catch(()=>({}));
  if(response.status===401){location.assign("/auth/login");throw new Error("session_required")}
  if(!response.ok){const error=new Error(typeof payload.error==="string"?payload.error:"request_failed");error.status=response.status;throw error}
  return payload;
}
function renderQueue(){
  const root=$("queue");root.replaceChildren();
  if(!queue.length){root.append(node("div","empty","پرونده‌ای برای نمایش وجود ندارد."));return}
  for(const item of queue){
    const id=String(item.caseId||"");const button=node("button","item");
    button.type="button";button.setAttribute("aria-current",String(id===selectedId));
    button.append(node("b","",label(item.caseType)+" · "+label(item.state)));
    button.append(node("span","","شناسه: "+shortId(id)+" · فروشگاه: "+String(item.tenantId||"—")));
    button.append(node("span","","ثبت: "+date(item.submittedAt)+" · دلیل: "+label(item.reasonCode)));
    button.addEventListener("click",()=>loadDetail(id));root.append(button);
  }
}
function fact(title,value){const item=node("div","fact");item.append(node("small","",title),node("b","",value));return item}
async function loadDetail(id){
  selectedId=id;renderQueue();const sequence=++detailRequest;
  $("detail").replaceChildren(node("div","empty","در حال دریافت جزئیات…"));setStatus("detail-status","در حال دریافت تاریخچه…");
  try{
    const result=await api("/"+encodeURIComponent(id));
    if(sequence!==detailRequest)return;
    const item=result.customerCase;
    if(!item||String(item.caseId)!==id)throw new Error("invalid_response");
    const facts=node("div","facts");
    facts.append(
      fact("شناسه پرونده",String(item.caseId||"—")),
      fact("شناسه فروشگاه",String(item.tenantId||"—")),
      fact("شناسه سفارش",String(item.orderId||"—")),
      fact("نوع پرونده",label(item.caseType)),
      fact("دلیل ثبت",label(item.reasonCode)),
      fact("وضعیت فعلی",label(item.state)),
      fact("کد پاسخ فروشنده",label(item.sellerResponseCode)),
      fact("کد پاسخ خریدار",label(item.buyerResponseCode)),
      fact("زمان ثبت",date(item.submittedAt)),
      fact("آخرین تغییر",date(item.updatedAt)),
      fact("زمان بسته‌شدن",date(item.closedAt))
    );
    const root=$("detail");root.replaceChildren(facts);
    if(item.historyTruncated===true)root.append(node("div","notice","نمایش تاریخچه به ۵۰۰ رویداد اخیر محدود شده است."));
    const history=node("div","history");
    const events=Array.isArray(item.history)?item.history:[];
    if(!events.length)history.append(node("div","empty","رویدادی برای نمایش ثبت نشده است."));
    for(const event of events){
      const entry=node("div","event");
      entry.append(node("b","",label(event.event)),node("span","","عامل: "+label(event.actor)+" · زمان: "+date(event.occurredAt)));
      history.append(entry);
    }
    root.append(node("h3","","تاریخچه رویدادها"),history);
    setStatus("detail-status","جزئیات و تاریخچه از API فقط‌خواندنی دریافت شد.","success");
  }catch(error){
    if(sequence!==detailRequest)return;
    if(error.message==="session_required")return;
    setStatus("detail-status",error.status===404?"پرونده وجود ندارد یا مجوز مشاهده فعال نیست.":"دریافت جزئیات انجام نشد؛ اتصال را بررسی کنید.","error");
    $("detail").replaceChildren(node("div","empty","جزئیات در دسترس نیست."));
  }
}
async function loadQueue(){
  const sequence=++queueRequest;
  selectedId=null;detailRequest++;$("detail").replaceChildren(node("div","empty","برای مشاهده جزئیات، یک پرونده را از صف انتخاب کنید."));
  setStatus("detail-status","");setStatus("queue-status","در حال دریافت صف…");$("queue").replaceChildren(node("div","empty","در حال دریافت صف پرونده‌ها…"));
  try{
    const result=await api("?limit=50");if(sequence!==queueRequest)return;queue=Array.isArray(result.cases)?result.cases:[];renderQueue();
    setStatus("queue-status",queue.length+" پرونده دریافت شد.","success");
  }catch(error){
    if(sequence!==queueRequest)return;
    queue=[];renderQueue();if(error.message==="session_required")return;
    setStatus("queue-status",error.status===404?"دسترسی مشاهده پرونده‌ها برای این حساب فعال نیست.":"صف پرونده‌ها در دسترس نیست؛ اتصال را بررسی کنید.","error");
  }
}
$("refresh").addEventListener("click",loadQueue);
$("refresh-notifications").addEventListener("click",loadNotifications);
loadNotifications();
loadQueue();
})();