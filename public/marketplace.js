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
  var timer=null,requestNumber=0,offset=0,limit=12,selectedCategory="",loading=false,activeController=null;
  var total=0,renderedStores=new Set(),paginationRetryRequired=false,marketplaceBaseDomain=null;
  var feedObserver=typeof IntersectionObserver==="function"?new IntersectionObserver(function(entries){
    if(entries.some(function(entry){return entry.isIntersecting;})&&!loading&&!paginationRetryRequired&&offset+limit<total){offset+=limit;load(true);}
  },{rootMargin:"900px 0px"}):null;
  if(feedObserver)feedObserver.observe(pagination);
  else window.addEventListener("scroll",function(){
    if(!loading&&!paginationRetryRequired&&offset+limit<total&&pagination.getBoundingClientRect().top<window.innerHeight+900){offset+=limit;load(true);}
  },{passive:true});
  var categoryLabels={
    apparel_bags_shoes:"پوشاک، کیف و کفش",
    jewelry_accessories:"زیورآلات و اکسسوری",
    home_kitchen_decor:"خانه، آشپزخانه و دکوراسیون",
    handicrafts_art:"صنایع‌دستی و محصولات هنری",
    beauty_personal_care:"زیبایی و مراقبت شخصی",
    food_grocery:"خوراکی و محصولات غذایی",
    toys_children:"کودک، اسباب‌بازی و سرگرمی",
    books_stationery:"کتاب، نوشت‌افزار و لوازم تحریر"
  };
  function storefrontOrigin(slug){
    if(!marketplaceBaseDomain||typeof slug!=="string"||!/^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/.test(slug))return null;
    return "https://"+slug+"."+marketplaceBaseDomain;
  }
  function node(tag,cls,value){
    var item=document.createElement(tag);
    if(cls)item.className=cls;
    if(value!==undefined)item.textContent=value;
    return item;
  }
  function fallbackEmoji(category){
    var icons={apparel_bags_shoes:"👜",jewelry_accessories:"💍",home_kitchen_decor:"🍽️",handicrafts_art:"🕯️",beauty_personal_care:"🧼",food_grocery:"🍯",toys_children:"🧸",books_stationery:"📚"};
    return icons[category]||"🎁";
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
    paginationRetryRequired=false;
    pagination.replaceChildren();
    pagination.hidden=offset+limit>=total;
  }
  function render(data,append){
    if(!append){
      products.replaceChildren();
      shops.replaceChildren();
      renderedStores.clear();
    }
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
        image.addEventListener("error",function(){image.remove();photo.appendChild(node("span","photo-fallback",fallbackEmoji(item.categoryCode)));},{once:true});
        photo.appendChild(image);
      }else{
        photo.appendChild(node("span","photo-fallback",fallbackEmoji(item.categoryCode)));
      }
      photo.appendChild(node("span","tag",categoryLabels[item.categoryCode]||"محصول"));
      var body=node("div","pbody");
      body.appendChild(node("h3","",item.name||"محصول"));
      if(typeof item.description==="string"&&item.description.trim())body.appendChild(node("p","product-description",item.description));
      body.appendChild(node("span","store","از غرفهٔ "+(item.storeName||"فروشنده")));
      var line=node("div","price");
      line.appendChild(node("b","",price(item)));
      line.appendChild(node("small","","جزئیات و خرید"));
      body.appendChild(line);
      var storeOrigin=storefrontOrigin(item.storeSlug);
      if(validStore && validProduct && storeOrigin){
        var link=node("a","more","بزن بریم ببینیم ←");
        link.href=storeOrigin+"/products/"+encodeURIComponent(item.productId);
        link.rel="noopener";
        link.setAttribute("aria-label","دیدن "+(item.name||"محصول")+" در فروشگاه "+(item.storeName||"فروشنده"));
        body.appendChild(link);
      }
      card.appendChild(photo);card.appendChild(body);products.appendChild(card);
      if(validStore&&!renderedStores.has(item.storeSlug)){
        renderedStores.add(item.storeSlug);
        stores.set(item.storeSlug,item.storeName||"فروشگاه");
      }
    });
    if(!append&&(!data.items||data.items.length===0))products.appendChild(node("p","store","هنوز جنسی برای نمایش نداریم؛ یه وقت دیگه هم سر بزن!"));
    stores.forEach(function(name,slug){
      var storeOrigin=storefrontOrigin(slug);
      if(!storeOrigin)return;
      var card=node("a","shop");
      card.href=storeOrigin;
      card.setAttribute("aria-label","رفتن به فروشگاه "+name);
      card.appendChild(node("span","avatar","🏪"));
      var label=node("span","");
      label.appendChild(node("b","",name));
      label.appendChild(node("small","","یه فروشگاه از بازارچه"));
      card.appendChild(label);shops.appendChild(card);
    });
    if(!append&&renderedStores.size===0)shops.appendChild(node("p","store","به‌زودی فروشگاه‌های بیشتری اینجا می‌بینی."));
    var received=Array.isArray(data.items)?data.items.length:0;
    status.textContent=total?"تا الان "+Math.min(offset+received,total)+" تا از "+total+" محصول بازارچه رو دیدی":"";
    renderPagination();
  }
  function load(append){
    if(loading){
      if(append)return;
      requestNumber++;
      if(activeController)activeController.abort();
      loading=false;
    }
    loading=true;
    var current=++requestNumber;
    var controller=new AbortController();
    activeController=controller;
    var params=new URLSearchParams();
    var q=input.value.trim();
    if(q)params.set("q",q);
    if(selectedCategory)params.set("category",selectedCategory);
    params.set("limit",String(limit));params.set("offset",String(offset));
    if(!append)products.replaceChildren(node("p","store","داریم جنسای بازارچه رو می‌چینیم…"));
    status.textContent="";
    fetch("/api/public/marketplace/catalogue?"+params.toString(),{headers:{accept:"application/json"},credentials:"omit",signal:controller.signal})
      .then(function(response){if(!response.ok)throw new Error("catalogue unavailable");return response.json();})
      .then(function(data){if(current===requestNumber)render(data,!!append);})
      .catch(function(error){
        if(current===requestNumber&&!(error&&error.name==="AbortError")){
          if(append){
            offset=Math.max(0,offset-limit);
            paginationRetryRequired=true;
            pagination.replaceChildren();
            pagination.hidden=false;
            var retry=node("button","page-button","بارگذاری دوباره محصولات");
            retry.type="button";
            retry.addEventListener("click",function(){
              if(loading||!paginationRetryRequired)return;
              paginationRetryRequired=false;
              offset+=limit;
              load(true);
            });
            pagination.appendChild(retry);
            status.textContent="بارگذاری محصولات بیشتر انجام نشد؛ برای تلاش دوباره دکمه را بزن.";
          }else{
            products.replaceChildren(node("p","store","الان بازارچه لود نشد؛ برای تلاش دوباره دکمه را بزن."));
            shops.replaceChildren(node("p","store","فعلاً فروشگاه‌ها باز نمی‌شن؛ بعداً دوباره سر بزن."));
            categories.replaceChildren();
            paginationRetryRequired=true;
            pagination.replaceChildren();
            pagination.hidden=false;
            var retryInitial=node("button","page-button","بارگذاری دوباره بازارچه");
            retryInitial.type="button";
            retryInitial.addEventListener("click",function(){
              if(loading||!paginationRetryRequired)return;
              paginationRetryRequired=false;
              offset=0;
              load(false);
            });
            pagination.appendChild(retryInitial);
            status.textContent="بارگذاری بازارچه انجام نشد؛ برای تلاش دوباره دکمه را بزن.";
          }
        }
      }).finally(function(){
        if(current===requestNumber){
          loading=false;
          activeController=null;
          if(feedObserver&&!pagination.hidden){feedObserver.unobserve(pagination);feedObserver.observe(pagination);}
        }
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
      buyerStatus.textContent="دارم بین جنسای بازارچه می‌گردم…";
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
            var card=node("article","buyer-chat-product");
            var photo=node("div","buyer-chat-product-photo");
            var image=node("img","buyer-chat-product-image");
            image.src="/api/public/marketplace/stores/"+encodeURIComponent(item.storeSlug)+"/products/"+encodeURIComponent(item.productId)+"/image";
            image.alt=String(item.name||"تصویر محصول");
            image.loading="lazy";image.decoding="async";
            image.addEventListener("error",function(){image.remove();photo.appendChild(node("span","photo-fallback",fallbackEmoji(item.categoryCode)));},{once:true});
            photo.appendChild(image);
            card.appendChild(photo);
            var body=node("div","buyer-chat-product-body");
            body.appendChild(node("b","",String(item.name||"محصول")));
            if(typeof item.description==="string"&&item.description.trim())body.appendChild(node("p","product-description",item.description));
            body.appendChild(node("small","","از غرفهٔ "+String(item.storeName||"فروشنده")));
            if(typeof item.categoryCode==="string"&&item.categoryCode)body.appendChild(node("small","","دسته‌بندی: "+(categoryLabels[item.categoryCode]||"سایر دسته‌ها")));
            body.appendChild(node("strong","",price(item)));
            var storeOrigin=storefrontOrigin(item.storeSlug);
            if(!storeOrigin)return;
            var link=node("a","more","بزن بریم ببینیم ←");
            link.href=storeOrigin+"/products/"+encodeURIComponent(item.productId);
            link.rel="noopener";
            body.appendChild(link);
            card.appendChild(body);
            buyerProducts.appendChild(card);
          });
        }
        buyerHistory.push({role:"user",content:message});
        buyerHistory=buyerHistory.slice(-8);
        buyerInput.value="";
        buyerStatus.textContent=data.catalogueSearched
          ?"بر اساس "+String(data.productsConsidered||0)+" تا محصول رو گشتم و این پیشنهادها رو پیدا کردم."
          :"اگه رنگ یا قیمت خاصی مدنظرته، بگو تا بهتر بگردم.";
      }).catch(function(error){
        buyerStatus.textContent=error&&error.message==="rate_limited"
          ?"یه کم تندتند پرسیدی! چند لحظه صبر کن و دوباره بپرس."
          :"فعلاً نمی‌تونم بگردم؛ از جست‌وجوی بالای صفحه هم می‌تونی کمک بگیری.";
      }).finally(function(){
        buyerSend.disabled=false;
        buyerInput.disabled=false;
        buyerInput.focus();
      });
    });
  }
  fetch("/api/public/marketplace/config",{headers:{accept:"application/json"},credentials:"omit"})
    .then(function(response){if(!response.ok)throw new Error("marketplace config unavailable");return response.json();})
    .then(function(config){
      if(!config||typeof config.baseDomain!=="string"||config.baseDomain.length>253||
         !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(config.baseDomain))
        throw new Error("invalid marketplace base domain");
      marketplaceBaseDomain=config.baseDomain.toLowerCase();
      load();
    })
    .catch(function(){status.textContent="فعلاً امکان اتصال به بازارچه فراهم نیست؛ کمی بعد دوباره تلاش کن.";});
})();