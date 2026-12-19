(function(){
  "use strict";
  var form=document.getElementById("marketplace-search");
  var input=document.getElementById("marketplace-query");
  var products=document.getElementById("marketplace-products");
  var shops=document.getElementById("marketplace-shops");
  var status=document.getElementById("marketplace-status");
  if(!form||!input||!products||!shops||!status)return;
  var timer=null,requestNumber=0;
  function node(tag,cls,value){
    var item=document.createElement(tag);
    if(cls)item.className=cls;
    if(value!==undefined)item.textContent=value;
    return item;
  }
  function price(item){
    try{
      var minor=BigInt(item.priceMinorUnits||"0");
      var exponent=Number(item.currencyMinorUnitExponent||0);
      var scale=10n**BigInt(exponent);
      var whole=(minor/scale).toString();
      var fraction=exponent?(minor%scale).toString().padStart(exponent,"0"):"";
      return whole+(fraction?"."+fraction:"")+" "+String(item.currencyCode||"");
    }catch(_error){return "قیمت را از فروشنده بپرس";}
  }
  function render(data){
    products.replaceChildren();
    shops.replaceChildren();
    var stores=new Map();
    (Array.isArray(data.items)?data.items:[]).forEach(function(item){
      var card=node("article","product");
      var photo=node("div","photo","🛍️");
      photo.appendChild(node("span","tag",item.categoryCode||"محصول"));
      var body=node("div","pbody");
      body.appendChild(node("h3","",item.name||"محصول"));
      body.appendChild(node("span","store","از فروشگاه "+(item.storeName||"فروشنده")));
      var line=node("div","price");
      line.appendChild(node("b","",price(item)));
      line.appendChild(node("small","","هماهنگی مستقیم با فروشنده"));
      body.appendChild(line);
      card.appendChild(photo);
      card.appendChild(body);
      products.appendChild(card);
      if(item.storeSlug&&!stores.has(item.storeSlug))stores.set(item.storeSlug,item.storeName||"فروشگاه");
    });
    if(!data.items||data.items.length===0)products.appendChild(node("p","store","هنوز محصولی برای نمایش پیدا نکردیم. بعداً دوباره سر بزن."));
    stores.forEach(function(name){
      var card=node("div","shop");
      card.appendChild(node("span","avatar","🏪"));
      var label=node("span","");
      label.appendChild(node("b","",name));
      label.appendChild(node("small","","فروشگاه فعال در بازارچه"));
      card.appendChild(label);
      shops.appendChild(card);
    });
    if(stores.size===0)shops.appendChild(node("p","store","فروشگاه‌های منتشرشده به‌زودی اینجا دیده می‌شن."));
    status.textContent=data.total?"نمایش "+data.items.length+" محصول از "+data.total+" محصول منتشرشده":"";
  }
  function load(){
    var current=++requestNumber;
    var params=new URLSearchParams();
    var q=input.value.trim();
    if(q)params.set("q",q);
    params.set("limit","24");
    products.replaceChildren(node("p","store","داریم محصولات واقعی رو پیدا می‌کنیم…"));
    status.textContent="";
    fetch("/api/public/marketplace/catalogue?"+params.toString(),{headers:{accept:"application/json"},credentials:"omit"})
      .then(function(response){if(!response.ok)throw new Error("catalogue unavailable");return response.json();})
      .then(function(data){if(current===requestNumber)render(data);})
      .catch(function(){
        if(current===requestNumber){
          products.replaceChildren(node("p","store","فعلاً نتونستیم محصولات رو بارگذاری کنیم. چند لحظه دیگه دوباره امتحان کن."));
          shops.replaceChildren(node("p","store","اطلاعات فروشگاه‌ها در دسترس نیست."));
          status.textContent="";
        }
      });
  }
  form.addEventListener("submit",function(event){
    event.preventDefault();
    if(timer)clearTimeout(timer);
    load();
    document.getElementById("discover").scrollIntoView({behavior:"smooth"});
  });
  input.addEventListener("input",function(){
    if(timer)clearTimeout(timer);
    timer=setTimeout(load,300);
  });
  load();
})();
