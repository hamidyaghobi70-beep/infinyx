(function(){
  "use strict";
  var form=document.getElementById("marketplace-search");
  var input=document.getElementById("marketplace-query");
  var products=document.getElementById("marketplace-products");
  var shops=document.getElementById("marketplace-shops");
  var status=document.getElementById("marketplace-status");
  var categories=document.getElementById("marketplace-categories");
  var pagination=document.getElementById("marketplace-pagination");
  if(!form||!input||!products||!shops||!status||!categories||!pagination)return;
  var timer=null,requestNumber=0,offset=0,limit=12,selectedCategory="",loading=false;
  var total=0;
  var feedObserver=typeof IntersectionObserver==="function"?new IntersectionObserver(function(entries){
    if(entries.some(function(entry){return entry.isIntersecting;})&&!loading&&offset+limit<total){offset+=limit;load(true);}
  },{rootMargin:"650px 0px"}):null;
  if(feedObserver)feedObserver.observe(pagination);
  var categoryLabels={
    jewelry_accessories:"زیورآلات و اکسسوری",
    apparel_bags_shoes:"پوشاک، کیف و کفش",
    decor_handicrafts_art:"دکور، صنایع‌دستی و هنر",
    cosmetics_personal_care:"زیبایی و مراقبت شخصی",
    home_kitchen:"خانه و آشپزخانه",
    furniture_large_appliances:"مبلمان و لوازم بزرگ",
    toys_children:"اسباب‌بازی و کودک",
    books_stationery_cultural:"کتاب و لوازم‌التحریر",
    food_home_made:"خوراکی‌های خانگی",
    tools_equipment_parts:"ابزار و قطعات",
    mobile_computer_electronics:"موبایل و کالای دیجیتال"
  };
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
      if(!Number.isInteger(exponent)||exponent<0||exponent>3)throw new Error("invalid currency exponent");
      var scale=10n**BigInt(exponent);
      var whole=(minor/scale).toString();
      var fraction=exponent?(minor%scale).toString().padStart(exponent,"0"):"";
      return whole+(fraction?"."+fraction:"")+" "+String(item.currencyCode||"");
    }catch(_error){return "قیمت را از فروشنده بپرس";}
  }
  function renderCategories(items){
    categories.replaceChildren();
    var all=node("button","category-chip"+(!selectedCategory?" selected":""),"همه محصولات");
    all.type="button";
    all.addEventListener("click",function(){selectedCategory="";offset=0;load();});
    categories.appendChild(all);
    (Array.isArray(items)?items:[]).forEach(function(code){
      if(typeof code!=="string"||!code||code.length>64)return;
      var button=node("button","category-chip"+(selectedCategory===code?" selected":""),categoryLabels[code]||"سایر دسته‌ها");
      button.type="button";
      button.addEventListener("click",function(){selectedCategory=code;offset=0;load();});
      categories.appendChild(button);
    });
  }
  function renderPagination(){
    pagination.replaceChildren();
    if(offset+limit>=total){pagination.hidden=true;return;}
    var next=node("button","page-button","بارگذاری محصولات بیشتر");
    next.type="button";
    next.hidden=!!feedObserver;
    next.addEventListener("click",function(){
      if(loading||offset+limit>=total)return;
      offset+=limit;
      load(true);
    });
    pagination.appendChild(next);
    pagination.hidden=false;
  }
  function render(data,append){
    if(!append)products.replaceChildren();
    shops.replaceChildren();
    total=Number.isSafeInteger(data.total)&&data.total>=0?data.total:0;
    renderCategories(data.categories);
    var stores=new Map();
    (Array.isArray(data.items)?data.items:[]).forEach(function(item){
      var card=node("article","product");
      var photo=node("div","photo");
      var validStore=typeof item.storeSlug==="string" && /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(item.storeSlug);
      var validProduct=typeof item.productId==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.productId);
      if(validStore&&validProduct){
        var image=node("img","product-photo");
        image.src="/api/public/marketplace/stores/"+encodeURIComponent(item.storeSlug)+"/products/"+encodeURIComponent(item.productId)+"/image";
        image.alt=item.name||"تصویر محصول";
        image.loading="lazy";image.decoding="async";
        image.addEventListener("error",function(){image.remove();photo.appendChild(node("span","photo-fallback","🛍️"));},{once:true});
        photo.appendChild(image);
      }else{
        photo.appendChild(node("span","photo-fallback","🛍️"));
      }
      photo.appendChild(node("span","tag",categoryLabels[item.categoryCode]||"محصول"));
      var body=node("div","pbody");
      body.appendChild(node("h3","",item.name||"محصول"));
      if(typeof item.description==="string"&&item.description.trim())body.appendChild(node("p","product-description",item.description));
      body.appendChild(node("span","store","از فروشگاه "+(item.storeName||"فروشنده")));
      var line=node("div","price");
      line.appendChild(node("b","",price(item)));
      line.appendChild(node("small","","هماهنگی مستقیم با فروشنده"));
      body.appendChild(line);
      if(validStore && validProduct){
        var link=node("a","more","دیدن محصول در فروشگاه ←");
        link.href="https://"+item.storeSlug+".rinovyx.ir/#product-"+item.productId;
        link.rel="noopener";
        link.setAttribute("aria-label","دیدن "+(item.name||"محصول")+" در فروشگاه "+(item.storeName||"فروشنده"));
        body.appendChild(link);
      }
      card.appendChild(photo);card.appendChild(body);products.appendChild(card);
      if(item.storeSlug&&!stores.has(item.storeSlug))stores.set(item.storeSlug,item.storeName||"فروشگاه");
    });
    if(!append&&(!data.items||data.items.length===0))products.appendChild(node("p","store","هنوز محصولی برای نمایش پیدا نکردیم. بعداً دوباره سر بزن."));
    stores.forEach(function(name,slug){
      var card=node("a","shop");
      card.href="https://"+encodeURIComponent(slug)+".rinovyx.ir";
      card.setAttribute("aria-label","رفتن به فروشگاه "+name);
      card.appendChild(node("span","avatar","🏪"));
      var label=node("span","");
      label.appendChild(node("b","",name));
      label.appendChild(node("small","","فروشگاه فعال در بازارچه"));
      card.appendChild(label);shops.appendChild(card);
    });
    if(stores.size===0)shops.appendChild(node("p","store","فروشگاه‌های منتشرشده به‌زودی اینجا دیده می‌شن."));
    status.textContent=total?"تا اینجا "+Math.min(offset+limit,total)+" محصول از "+total+" محصول منتشرشده رو دیدی":"";
    renderPagination();
  }
  function load(append){
    if(loading)return;
    loading=true;
    var current=++requestNumber;
    var params=new URLSearchParams();
    var q=input.value.trim();
    if(q)params.set("q",q);
    if(selectedCategory)params.set("category",selectedCategory);
    params.set("limit",String(limit));params.set("offset",String(offset));
    if(!append)products.replaceChildren(node("p","store","داریم محصولات واقعی رو پیدا می‌کنیم…"));
    status.textContent="";
    fetch("/api/public/marketplace/catalogue?"+params.toString(),{headers:{accept:"application/json"},credentials:"omit"})
      .then(function(response){if(!response.ok)throw new Error("catalogue unavailable");return response.json();})
      .then(function(data){if(current===requestNumber)render(data,!!append);})
      .catch(function(){
        if(current===requestNumber){
          if(!append)products.replaceChildren(node("p","store","فعلاً نتونستیم محصولات رو بارگذاری کنیم. چند لحظه دیگه دوباره امتحان کن."));
          shops.replaceChildren(node("p","store","اطلاعات فروشگاه‌ها در دسترس نیست."));
          categories.replaceChildren();pagination.hidden=true;status.textContent="";
        }
      }).finally(function(){
        loading=false;
        if(feedObserver&&!pagination.hidden){feedObserver.unobserve(pagination);feedObserver.observe(pagination);}
      });
  }
  form.addEventListener("submit",function(event){event.preventDefault();if(timer)clearTimeout(timer);offset=0;load();document.getElementById("discover").scrollIntoView({behavior:"smooth"});});
  input.addEventListener("input",function(){if(timer)clearTimeout(timer);timer=setTimeout(function(){offset=0;load();},300);});
  var buyerForm=document.getElementById("buyer-chat-form");
  var buyerInput=document.getElementById("buyer-chat-input");
  var buyerLog=document.getElementById("buyer-chat-log");
  var buyerProducts=document.getElementById("buyer-chat-products");
  var buyerSend=document.getElementById("buyer-chat-send");
  var buyerStatus=document.getElementById("buyer-chat-status");
  var buyerHistory=[];
  function appendBuyerMessage(role,content){
    var message=node("div","buyer-chat-message "+role,content);
    buyerLog.appendChild(message);
    buyerLog.scrollTop=buyerLog.scrollHeight;
  }
  if(buyerForm&&buyerInput&&buyerLog&&buyerSend&&buyerStatus){
    buyerForm.addEventListener("submit",function(event){
      event.preventDefault();
      var message=buyerInput.value.trim();
      if(!message||message.length>1200||buyerSend.disabled)return;
      buyerSend.disabled=true;
      buyerInput.disabled=true;
      buyerStatus.textContent="دستیار داره محصولات بازارچه رو بررسی می‌کنه…";
      fetch("/api/public/marketplace/assistant",{
        method:"POST",
        headers:{"content-type":"application/json",accept:"application/json"},
        credentials:"omit",
        body:JSON.stringify({message:message,history:buyerHistory.slice(-8)})
      }).then(function(response){
        if(!response.ok)throw new Error(response.status===429?"rate_limited":"assistant_unavailable");
        return response.json();
      }).then(function(data){
        if(typeof data.reply!=="string"||!data.reply.trim())throw new Error("invalid_reply");
        appendBuyerMessage("user",message);
        appendBuyerMessage("assistant",data.reply);
        if(buyerProducts){
          buyerProducts.replaceChildren();
          (Array.isArray(data.products)?data.products:[]).forEach(function(item){
            if(!item||typeof item.productId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.productId)||
              typeof item.storeSlug!=="string"||!/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(item.storeSlug))return;
            var card=node("a","buyer-chat-product");
            card.href="https://"+encodeURIComponent(item.storeSlug)+".rinovyx.ir/#product-"+encodeURIComponent(item.productId);
            card.appendChild(node("b","",String(item.name||"محصول")));
            card.appendChild(node("small","","از فروشگاه "+String(item.storeName||"فروشنده")));
            card.appendChild(node("small","",price(item)));
            card.appendChild(node("small","","دیدن محصول ←"));
            buyerProducts.appendChild(card);
          });
        }
        buyerHistory.push({role:"user",content:message},{role:"assistant",content:data.reply});
        buyerHistory=buyerHistory.slice(-8);
        buyerInput.value="";
        buyerStatus.textContent=data.catalogueSearched
          ?"بر اساس "+String(data.productsConsidered||0)+" محصول منتشرشدهٔ بازارچه پاسخ داده شد."
          :"برای دقیق‌ترشدن پیشنهاد، می‌تونی جزئیات بیشتری بگی.";
      }).catch(function(error){
        buyerStatus.textContent=error&&error.message==="rate_limited"
          ?"تعداد درخواست‌ها در این بازه زیاد شده؛ کمی بعد دوباره امتحان کن."
          :"دستیار خرید فعلاً در دسترس نیست. می‌تونی از جست‌وجوی بازارچه استفاده کنی.";
      }).finally(function(){
        buyerSend.disabled=false;
        buyerInput.disabled=false;
        buyerInput.focus();
      });
    });
  }
  load();
})();