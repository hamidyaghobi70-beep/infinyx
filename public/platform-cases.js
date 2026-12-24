(()=>{"use strict";
const $=id=>document.getElementById(id);
let queue=[],selectedId=null,detailRequest=0,queueRequest=0;
const labels={
  complaint:"شکایت مشتری",delivery_issue:"مشکل در تحویل",open:"باز",responded:"پاسخ داده‌شده",
  closed:"بسته‌شده",buyer:"خریدار",seller:"فروشنده",platform:"پلتفرم",system:"سامانه",
  case_submitted:"ثبت پرونده",seller_responded:"پاسخ فروشنده",buyer_responded:"پاسخ خریدار",
  case_closed:"بسته‌شدن پرونده",delivery_objection:"اعتراض به تحویل",buyer_objection:"اعتراض خریدار",
  delivery_notice_recorded:"ثبت اعلام تحویل",buyer_confirmed:"تأیید خریدار",auto_confirmed:"تأیید خودکار"
};

function node(tag,cls,value){const n=document.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=String(value);return n}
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
loadQueue();
let reviewQueue=[],selectedReviewId=null,reviewQueueRequest=0,reviewDetailRequest=0,reviewCsrfToken=null;
async function reviewApi(path,method="GET",body){
  const headers={Accept:"application/json"};
  if(method!=="GET"){
    if(!reviewCsrfToken){
      const sessionResponse=await fetch("/auth/session",{credentials:"same-origin",cache:"no-store",headers:{Accept:"application/json"}});
      const session=await sessionResponse.json().catch(()=>({}));
      if(!sessionResponse.ok||session.authenticated!==true||typeof session.csrfToken!=="string")throw new Error("session_required");
      reviewCsrfToken=session.csrfToken;
    }
    headers["Content-Type"]="application/json";headers["x-infinyx-csrf"]=reviewCsrfToken;
  }
  const response=await fetch("/api/platform"+path,{method,credentials:"same-origin",cache:"no-store",headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  const payload=await response.json().catch(()=>({}));
  if(response.status===401){location.assign("/auth/login");throw new Error("session_required")}
  if(!response.ok){const error=new Error(typeof payload.error==="string"?payload.error:"review_request_failed");error.status=response.status;throw error}
  return payload;
}
function renderReviewQueue(){
  const root=$("reviews-queue");root.replaceChildren();
  if(!reviewQueue.length){root.append(node("div","empty","نظری برای نمایش وجود ندارد."));return}
  for(const review of reviewQueue){
    const id=String(review.reviewId||"");const button=node("button","item");
    button.type="button";button.setAttribute("aria-current",String(id===selectedReviewId));
    button.append(node("b","",String(review.moderationStatus==="hidden"?"پنهان":"نمایش عمومی")+" · "+shortId(id)));
    button.append(node("span","","فروشگاه: "+String(review.tenantId||"—")+" · سفارش: "+shortId(review.orderId)));
    button.append(node("span","","گزارش‌ها: "+String(Array.isArray(review.reports)?review.reports.length:0)+" · ثبت: "+date(review.submittedAt)));
    button.addEventListener("click",()=>showReviewDetail(id));root.append(button);
  }
}
function showReviewDetail(id){
  selectedReviewId=id;renderReviewQueue();const sequence=++reviewDetailRequest;
  const review=reviewQueue.find(item=>String(item.reviewId)===id);
  const root=$("review-detail");root.replaceChildren();
  if(!review){root.append(node("div","empty","نظر انتخاب‌شده دیگر در صف نیست."));return}
  const ratings=review.ratings||{};
  const facts=node("div","facts");
  facts.append(
    fact("شناسه نظر",String(review.reviewId||"—")),
    fact("شناسه فروشگاه",String(review.tenantId||"—")),
    fact("شناسه سفارش",String(review.orderId||"—")),
    fact("وضعیت نمایش",review.moderationStatus==="hidden"?"پنهان":"نمایش عمومی"),
    fact("کیفیت کالا",String(ratings.productQuality??"—")+" از ۵"),
    fact("تطابق توضیحات",String(ratings.descriptionAccuracy??"—")+" از ۵"),
    fact("ارتباط فروشنده",String(ratings.sellerCommunication??"—")+" از ۵"),
    fact("تجربه تحویل",String(ratings.deliveryExperience??"—")+" از ۵"),
    fact("زمان ثبت",date(review.submittedAt))
  );
  root.append(facts,node("h3","","متن نظر"),node("p","event",typeof review.reviewText==="string"?review.reviewText:"خریدار متنی ثبت نکرده است."));
  if(typeof review.sellerResponse==="string"&&review.sellerResponse)root.append(node("h3","","پاسخ فروشنده"),node("p","event",review.sellerResponse));
  root.append(node("h3","","گزارش‌های خریداران"));
  const reports=Array.isArray(review.reports)?review.reports:[];
  if(!reports.length)root.append(node("div","empty","گزارشی برای این نظر ثبت نشده است."));
  else for(const report of reports)root.append(node("div","event",String(report.reasonCode||"سایر")+" · "+date(report.createdAt)));
  const form=node("form","");const reason=node("textarea","");
  reason.rows=3;reason.maxLength=500;reason.placeholder="دلیل مستند اقدام را بنویس (حداقل ۸ نویسه)…";reason.required=true;
  reason.setAttribute("aria-label","دلیل مستند اقدام مدیریتی");
  const actions=node("div","actions");
  const actionButton=(action,labelText)=>{
    const button=node("button","btn",labelText);button.type="button";
    button.addEventListener("click",()=>moderateReview(id,action,reason,button,sequence));actions.append(button);
  };
  if(review.moderationStatus==="hidden")actionButton("restore","بازگردانی به نمایش عمومی");
  else actionButton("hide","پنهان‌کردن نظر از نمایش عمومی");
  form.append(reason,actions);root.append(node("h3","","اقدام مدیریتی"),form);
}
async function moderateReview(id,action,reason,button,detailSequence){
  const value=reason.value.trim();
  if(value.length<8||value.length>500){setStatus("review-detail-status","دلیل باید بین ۸ تا ۵۰۰ نویسه باشد.","error");return}
  button.disabled=true;setStatus("review-detail-status","در حال ثبت اقدام ممیزی‌پذیر…");
  try{
    await reviewApi("/customer-reviews/"+encodeURIComponent(id)+"/moderate","POST",{action,reason:value});
    setStatus("review-detail-status",action==="hide"?"نظر از نمایش عمومی پنهان شد.":"نظر دوباره در نمایش عمومی قرار گرفت.","success");
    await loadReviewQueue(id);
  }catch(error){
    button.disabled=false;
    setStatus("review-detail-status",error.status===404?"مجوز این اقدام برای حساب فعال نیست یا نظر پیدا نشد.":"اقدام ثبت نشد؛ اتصال و مجوز را بررسی کن.","error");
  }
}
async function loadReviewQueue(keepSelected=null){
  const sequence=++reviewQueueRequest;setStatus("reviews-queue-status","در حال دریافت صف نظرها…");
  $("reviews-queue").replaceChildren(node("div","empty","در حال دریافت نظرها…"));
  try{
    const result=await reviewApi("/customer-reviews?limit=50");
    if(sequence!==reviewQueueRequest)return;
    reviewQueue=Array.isArray(result.reviews)?result.reviews:[];
    selectedReviewId=keepSelected&&reviewQueue.some(item=>String(item.reviewId)===keepSelected)?keepSelected:null;
    renderReviewQueue();
    setStatus("reviews-queue-status",reviewQueue.length+" نظر دریافت شد.","success");
    if(selectedReviewId)showReviewDetail(selectedReviewId);
    else{$("review-detail").replaceChildren(node("div","empty","برای مشاهده جزئیات، یک نظر را انتخاب کن."));setStatus("review-detail-status","")}
  }catch(error){
    if(sequence!==reviewQueueRequest)return;
    reviewQueue=[];renderReviewQueue();
    setStatus("reviews-queue-status",error.status===404?"مجوز بازبینی نظرها برای این حساب فعال نیست.":"صف نظرها در دسترس نیست؛ اتصال را بررسی کن.","error");
  }
}
$("reviews-refresh").addEventListener("click",()=>loadReviewQueue(selectedReviewId));
loadReviewQueue();
})();