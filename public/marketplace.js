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
  var storeReviewCache=new Map();
  var marketplaceCsrfToken=null;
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
  try{
    if(typeof URLSearchParams==="function"&&window.location&&typeof window.location.search==="string"){
      var initialParams=new URLSearchParams(window.location.search);
      var initialQuery=initialParams.get("q");
      var initialCategory=initialParams.get("category");
      if(initialQuery&&initialQuery.length<=120&&!/[\u0000-\u001f\u007f-\u009f]/.test(initialQuery))input.value=initialQuery;
      if(initialCategory&&Object.prototype.hasOwnProperty.call(categoryLabels,initialCategory))selectedCategory=initialCategory;
    }
  }catch(_){}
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
  var productArtworkByCategory={
    apparel_bags_shoes:"rinovyx-product-textile.svg",
    jewelry_accessories:"rinovyx-product-decor.svg",
    home_kitchen_decor:"rinovyx-product-pottery.svg",
    handicrafts_art:"rinovyx-product-pottery.svg",
    beauty_personal_care:"rinovyx-product-care.svg",
    food_grocery:"rinovyx-product-jam.svg",
    toys_children:"rinovyx-product-toys.svg",
    books_stationery:"rinovyx-product-books.svg"
  };
  function categoryArtworkUrl(category,productName){
    if(category==="food_grocery"&&/نان|کیک|کوکی|شیرینی|بیسکویت|کروسان/.test(String(productName||"")))return "/assets/rinovyx-product-bakery.svg";
    return "/assets/"+(productArtworkByCategory[category]||"rinovyx-product-decor.svg");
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
  function getMarketplaceCsrf(){
    if(marketplaceCsrfToken)return Promise.resolve(marketplaceCsrfToken);
    return fetch("/auth/session",{credentials:"same-origin",cache:"no-store",headers:{accept:"application/json"}})
      .then(function(response){return response.json().catch(function(){return {};}).then(function(session){
        if(!response.ok||session.authenticated!==true||typeof session.csrfToken!=="string")throw new Error("session_required");
        marketplaceCsrfToken=session.csrfToken;
        return marketplaceCsrfToken;
      });});
  }
  function saveMarketplaceProduct(productId,button){
    button.disabled=true;
    button.textContent="در حال ذخیره…";
    getMarketplaceCsrf().then(function(token){
      return fetch("/api/buyer/saved-items/products/"+encodeURIComponent(productId),{
        method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{accept:"application/json","x-infinyx-csrf":token}
      }).then(function(response){return response.json().catch(function(){return {};}).then(function(payload){
        if(response.status===401||payload.error==="csrf_rejected")marketplaceCsrfToken=null;
        if(response.status===401)throw new Error("session_required");
        if(!response.ok)throw new Error(payload.error||"save_failed");
        return payload;
      });});
    }).then(function(result){
      if(result.kind==="saved"||result.kind==="already_saved"){
        button.textContent="ذخیره شد ✓";
        button.setAttribute("aria-label","محصول ذخیره شد");
        button.classList.add("saved");
        status.textContent="این محصول به علاقه‌مندی‌ها اضافه شد.";
      }else throw new Error("save_failed");
    }).catch(function(error){
      if(error&&error.message==="session_required"){
        button.textContent="ورود برای ذخیره";
        button.disabled=false;
        button.dataset.requiresLogin="true";
        status.textContent="برای ذخیره محصول در علاقه‌مندی‌ها ابتدا وارد حساب خودت شو.";
      }else{
        button.textContent="دوباره تلاش کن";
        button.disabled=false;
        status.textContent="ذخیره محصول انجام نشد؛ دوباره تلاش کن.";
      }
    });
  }
  function saveMarketplaceSeller(storeSlug,button){
    button.disabled=true;
    button.textContent="در حال ذخیره…";
    getMarketplaceCsrf().then(function(token){
      return fetch("/api/buyer/saved-items/sellers/"+encodeURIComponent(storeSlug),{
        method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{accept:"application/json","x-infinyx-csrf":token}
      }).then(function(response){return response.json().catch(function(){return {};}).then(function(payload){
        if(response.status===401||payload.error==="csrf_rejected")marketplaceCsrfToken=null;
        if(response.status===401)throw new Error("session_required");
        if(!response.ok)throw new Error(payload.error||"save_failed");
        return payload;
      });});
    }).then(function(result){
      if(result.kind==="saved"||result.kind==="already_saved"){
        button.textContent="دنبال شد ✓";
        button.setAttribute("aria-label","فروشگاه دنبال شد");
        button.classList.add("saved");
        status.textContent="این فروشگاه به علاقه‌مندی‌ها اضافه شد.";
      }else throw new Error("save_failed");
    }).catch(function(error){
      if(error&&error.message==="session_required"){
        button.textContent="ورود برای دنبال‌کردن";
        button.disabled=false;
        button.dataset.requiresLogin="true";
        status.textContent="برای دنبال‌کردن فروشگاه ابتدا وارد حساب خودت شو.";
      }else{
        button.textContent="دوباره تلاش کن";
        button.disabled=false;
        status.textContent="ذخیره فروشگاه انجام نشد؛ دوباره تلاش کن.";
      }
    });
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
  function loadStoreReviewSummary(slug,target){
    if(storeReviewCache.has(slug)){
      var cached=storeReviewCache.get(slug);
      if(typeof cached==="string")target.textContent=cached;
      else cached.then(function(label){target.textContent=label;});
      return;
    }
    target.textContent="در حال دریافت امتیاز خریداران…";
    var pending=fetch("/api/public/storefront/reviews/"+encodeURIComponent(slug),{headers:{accept:"application/json"},credentials:"omit"})
      .then(function(response){if(!response.ok)throw new Error("reviews unavailable");return response.json();})
      .then(function(data){
        var aggregate=data&&data.aggregate;
        return aggregate&&Number.isFinite(Number(aggregate.averageOverall))
          ? "امتیاز خریداران: "+Number(aggregate.averageOverall).toLocaleString("fa-IR")+" از ۵ · "+Number(aggregate.reviewCount||0).toLocaleString("fa-IR")+" نظر"
          : "امتیاز عمومی پس از ثبت حداقل ۵ نظر نمایش داده می‌شود";
      })
      .catch(function(){return "امتیاز خریداران فعلاً در دسترس نیست";});
    storeReviewCache.set(slug,pending);
    pending.then(function(label){
      storeReviewCache.set(slug,label);
      target.textContent=label;
    });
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
      var image=node("img","product-photo");
      var fallbackApplied=false;
      var fallbackUrl=categoryArtworkUrl(item.categoryCode,item.name);
      image.alt=item.name||"تصویر محصول";
      image.loading="lazy";image.decoding="async";
      image.addEventListener("error",function(){
        if(!fallbackApplied){
          fallbackApplied=true;
          image.src=fallbackUrl;
          image.alt=(categoryLabels[item.categoryCode]||"دسته‌بندی محصول")+" — تصویر نمونه";
          image.classList.add("product-photo-fallback");
          return;
        }
        image.remove();
        photo.appendChild(node("span","photo-fallback","تصویر محصول"));
      });
      if(validStore&&validProduct){
        image.src="/api/public/marketplace/stores/"+encodeURIComponent(item.storeSlug)+"/products/"+encodeURIComponent(item.productId)+"/image";
      }else{
        fallbackApplied=true;
        image.src=fallbackUrl;
        image.classList.add("product-photo-fallback");
      }
      photo.appendChild(image);
      photo.appendChild(node("span","tag",categoryLabels[item.categoryCode]||"محصول"));
      var body=node("div","pbody");
      body.appendChild(node("h3","",item.name||"محصول"));
      if(typeof item.description==="string"&&item.description.trim())body.appendChild(node("p","product-description",item.description));
      body.appendChild(node("span","store","از فروشگاه "+(item.storeName||"فروشنده")));
      if(validStore){
        var reviewSummary=node("small","store-review-summary","در حال دریافت امتیاز خریداران…");
        reviewSummary.setAttribute("aria-live","polite");
        body.appendChild(reviewSummary);
        loadStoreReviewSummary(item.storeSlug,reviewSummary);
      }
      var line=node("div","price");
      line.appendChild(node("b","",price(item)));
      line.appendChild(node("small","","دیدن محصول"));
      body.appendChild(line);
      var storeOrigin=storefrontOrigin(item.storeSlug);
      if(validStore && validProduct && storeOrigin){
        var link=node("a","more","بزن بریم ببینیم ←");
        link.href=storeOrigin+"/products/"+encodeURIComponent(item.productId);
        link.rel="noopener";
        link.setAttribute("aria-label","دیدن "+(item.name||"محصول")+" در فروشگاه "+(item.storeName||"فروشنده"));
        body.appendChild(link);
      }
      if(validProduct){
        var saveButton=node("button","save-product","♡ ذخیره برای بعد");
        saveButton.type="button";
        saveButton.setAttribute("aria-label","ذخیره "+(item.name||"محصول")+" در علاقه‌مندی‌ها");
        saveButton.addEventListener("click",function(){if(saveButton.dataset.requiresLogin==="true"){window.location.assign("/auth/login");return;}saveMarketplaceProduct(item.productId,saveButton);});
        body.appendChild(saveButton);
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
      var card=node("article","shop");
      var storeLink=node("a","shop-link");
      storeLink.href=storeOrigin;
      storeLink.setAttribute("aria-label","رفتن به فروشگاه "+name);
      storeLink.appendChild(node("span","avatar","🏪"));
      var label=node("span","");
      label.appendChild(node("b","",name));
      label.appendChild(node("small","","یکی از فروشگاه‌های بازارچه"));
      storeLink.appendChild(label);
      card.appendChild(storeLink);
      var saveSeller=node("button","save-seller","♡ دنبال کردن");
      saveSeller.type="button";
      saveSeller.setAttribute("aria-label","ذخیره فروشگاه "+name+" در علاقه‌مندی‌ها");
      saveSeller.addEventListener("click",function(){
        if(saveSeller.dataset.requiresLogin==="true"){window.location.assign("/auth/login");return;}
        saveMarketplaceSeller(slug,saveSeller);
      });
      card.appendChild(saveSeller);shops.appendChild(card);
    });
    if(!append&&renderedStores.size===0)shops.appendChild(node("p","store","به‌زودی فروشگاه‌های بیشتری هم اضافه می‌شن."));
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
    if(!append)products.replaceChildren(node("p","store","داریم محصول‌های بازارچه رو میاریم…"));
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
            var retry=node("button","page-button","دوباره تلاش کن");
            retry.type="button";
            retry.addEventListener("click",function(){
              if(loading||!paginationRetryRequired)return;
              paginationRetryRequired=false;
              offset+=limit;
              load(true);
            });
            pagination.appendChild(retry);
            status.textContent="محصول‌های بیشتری نیومد؛ دوباره تلاش کن.";
          }else{
            products.replaceChildren(node("p","store","بازارچه الان باز نشد؛ دوباره تلاش کن."));
            shops.replaceChildren(node("p","store","فعلاً فروشگاه‌ها باز نمی‌شن؛ یکم بعد دوباره امتحان کن."));
            categories.replaceChildren();
            paginationRetryRequired=true;
            pagination.replaceChildren();
            pagination.hidden=false;
            var retryInitial=node("button","page-button","دوباره تلاش کن");
            retryInitial.type="button";
            retryInitial.addEventListener("click",function(){
              if(loading||!paginationRetryRequired)return;
              paginationRetryRequired=false;
              offset=0;
              load(false);
            });
            pagination.appendChild(retryInitial);
            status.textContent="بازارچه بارگذاری نشد؛ دوباره تلاش کن.";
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
  fetch("/api/public/marketplace/config",{headers:{accept:"application/json"},credentials:"omit"})
    .then(function(response){if(!response.ok)throw new Error("marketplace config unavailable");return response.json();})
    .then(function(config){
      if(!config||typeof config.baseDomain!=="string"||config.baseDomain.length>253||
         !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(config.baseDomain))
        throw new Error("invalid marketplace base domain");
      marketplaceBaseDomain=config.baseDomain.toLowerCase();
      load();
    })
    .catch(function(){status.textContent="فعلاً به بازارچه وصل نشدیم؛ یکم بعد دوباره امتحان کن.";});
})();