(function () {
  "use strict";
  if (window.__rinovyxBuyerConversationInitialized) return;
  window.__rinovyxBuyerConversationInitialized = true;

  var storageKey = "rinovyx.buyer.conversation.session.v1";
  var uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  var currentSession = readSavedSession();
  var selectedProduct = null;
  var openingSession = false;

  var cards = Array.prototype.slice.call(document.querySelectorAll(".product[id^='product-']"));
  if (!cards.length) return;

  var style = document.createElement("style");
  style.textContent =
    ".rvx-chat-launch{display:block;width:100%;margin-top:12px;padding:10px 12px;border:1px solid #6f4a9e;border-radius:9px;background:#f3eef9;color:#32105f;font:inherit;font-weight:700;cursor:pointer}" +
    ".rvx-chat-panel{position:fixed;z-index:99999;right:16px;bottom:16px;width:360px;max-width:calc(100vw - 32px);max-height:76vh;display:flex;flex-direction:column;background:#fff;color:#211832;border:1px solid #d9cce9;border-radius:16px;box-shadow:0 12px 40px #1e123033;overflow:hidden;font-family:Tahoma,Arial,sans-serif}" +
    ".rvx-chat-panel[hidden]{display:none}" +
    ".rvx-chat-head{display:flex;align-items:center;gap:8px;padding:12px;background:#32105f;color:#fff}" +
    ".rvx-chat-head strong{flex:1;font-size:14px}" +
    ".rvx-chat-head select{max-width:92px;padding:6px;border-radius:7px;border:0;font:inherit}" +
    ".rvx-chat-head button,.rvx-chat-end{border:0;border-radius:7px;padding:7px 9px;background:#eee7f6;color:#32105f;font:inherit;cursor:pointer}" +
    ".rvx-chat-messages{padding:12px;overflow:auto;min-height:130px;max-height:42vh;display:flex;flex-direction:column;gap:8px}" +
    ".rvx-chat-message{max-width:92%;padding:9px 11px;border-radius:11px;line-height:1.8;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}" +
    ".rvx-chat-message.user{align-self:flex-start;background:#f0ebf6}" +
    ".rvx-chat-message.assistant{align-self:flex-end;background:#e8f4f3}" +
    ".rvx-chat-status{padding:0 12px 8px;color:#62566f;font-size:12px;min-height:18px}" +
    ".rvx-chat-form{display:flex;gap:7px;padding:10px;border-top:1px solid #eee7f4}" +
    ".rvx-chat-form input{min-width:0;flex:1;padding:10px;border:1px solid #d8cde7;border-radius:8px;font:inherit}" +
    ".rvx-chat-form button{padding:9px 12px;border:0;border-radius:8px;background:#32105f;color:#fff;font:inherit;cursor:pointer}" +
    ".rvx-chat-actions{display:flex;justify-content:space-between;padding:0 10px 10px}";
  document.head.appendChild(style);

  var panel = document.createElement("section");
  panel.className = "rvx-chat-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "گفت‌وگوی محصول با حمید و هانا");

  var head = document.createElement("div");
  head.className = "rvx-chat-head";
  var title = document.createElement("strong");
  title.textContent = "گفت‌وگوی محصول";
  var characterSelect = document.createElement("select");
  characterSelect.setAttribute("aria-label", "شخصیت گفت‌وگو");
  var hanaOption = document.createElement("option");
  hanaOption.value = "hana";
  hanaOption.textContent = "هانا";
  var hamidOption = document.createElement("option");
  hamidOption.value = "hamid";
  hamidOption.textContent = "حمید";
  characterSelect.append(hanaOption, hamidOption);
  var hideButton = document.createElement("button");
  hideButton.type = "button";
  hideButton.textContent = "بستن";
  head.append(title, characterSelect, hideButton);

  var messages = document.createElement("div");
  messages.className = "rvx-chat-messages";
  messages.setAttribute("role", "log");
  messages.setAttribute("aria-live", "polite");

  var status = document.createElement("div");
  status.className = "rvx-chat-status";
  status.textContent = "این نسخهٔ آزمایشی از پاسخ‌گوی محلی استفاده می‌کند؛ پاسخ‌ها فقط بر اساس مشخصات ثبت‌شده محصول هستند. برای نگهداری نشست، کوکی ضروری و امن استفاده می‌شود.";

  var form = document.createElement("form");
  form.className = "rvx-chat-form";
  var input = document.createElement("input");
  input.type = "text";
  input.name = "message";
  input.maxLength = 2000;
  input.autocomplete = "off";
  input.placeholder = "سؤال خود را بنویسید…";
  input.required = true;
  input.setAttribute("aria-label", "پیام شما");
  input.disabled = true;
  var sendButton = document.createElement("button");
  sendButton.type = "submit";
  sendButton.textContent = "ارسال";
  sendButton.disabled = true;
  form.append(input, sendButton);

  var actions = document.createElement("div");
  actions.className = "rvx-chat-actions";
  var endButton = document.createElement("button");
  endButton.type = "button";
  endButton.className = "rvx-chat-end";
  endButton.textContent = "پایان گفت‌وگو";
  actions.appendChild(endButton);

  panel.append(head, messages, status, form, actions);
  document.body.appendChild(panel);

  function readSavedSession() {
    try {
      var value = sessionStorage.getItem(storageKey);
      if (!value) return null;
      var parsed = JSON.parse(value);
      if (!parsed || !uuidPattern.test(parsed.sessionId) ||
          !uuidPattern.test(parsed.productId) ||
          (parsed.character !== "hamid" && parsed.character !== "hana")) {
        sessionStorage.removeItem(storageKey);
        return null;
      }
      return parsed;
    } catch (_error) {
      return null;
    }
  }

  function saveSession(session) {
    currentSession = session;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(session));
    } catch (_error) {
      // The HttpOnly cookie remains the credential; sessionStorage holds only a non-secret selector.
    }
  }

  function clearSavedSession() {
    currentSession = null;
    try { sessionStorage.removeItem(storageKey); } catch (_error) {}
  }

  function appendMessage(role, text) {
    var bubble = document.createElement("div");
    bubble.className = "rvx-chat-message " + (role === "buyer" ? "user" : "assistant");
    bubble.textContent = String(text || "");
    messages.appendChild(bubble);
    messages.scrollTop = messages.scrollHeight;
  }

  function clearMessages() {
    while (messages.firstChild) messages.removeChild(messages.firstChild);
  }

  function setStatus(text) {
    status.textContent = text;
  }

  function api(path, method, body) {
    var options = { method: method, credentials: "same-origin", headers: {} };
    if (body !== undefined) {
      options.headers["content-type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    return fetch(path, options);
  }

  async function endSession() {
    input.disabled = true;
    sendButton.disabled = true;
    var old = currentSession;
    if (old) {
      try {
        await api("/api/public/storefront/marketing-sessions/" + encodeURIComponent(old.sessionId), "DELETE");
      } catch (_error) {}
    }
    clearSavedSession();
    clearMessages();
  }

  async function createSession(product, character) {
    setStatus("در حال آماده‌سازی گفت‌وگو…");
    var response = await api("/api/public/storefront/marketing-sessions", "POST", {
      productId: product.id,
      character: character
    });
    if (!response.ok) throw new Error("session_create_failed");
    var data = await response.json();
    if (!data || !uuidPattern.test(data.sessionId)) throw new Error("session_response_invalid");
    saveSession({
      sessionId: data.sessionId,
      productId: product.id,
      character: data.character
    });
    clearMessages();
    setStatus("گفت‌وگو آماده است. سؤال خود را بنویسید.");
  }

  async function loadHistory(session) {
    var response = await api(
      "/api/public/storefront/marketing-sessions/" + encodeURIComponent(session.sessionId) + "/messages",
      "GET"
    );
    if (!response.ok) return false;
    var data = await response.json();
    clearMessages();
    (Array.isArray(data.messages) ? data.messages : []).forEach(function (message) {
      appendMessage(message.role, message.content);
    });
    return true;
  }

  async function openForProduct(product) {
    if (openingSession) return;
    openingSession = true;
    selectedProduct = product;
    input.disabled = true;
    sendButton.disabled = true;
    panel.hidden = false;
    title.textContent = product.name;
    var character = characterSelect.value;
    try {
      if (currentSession &&
          (currentSession.productId !== product.id || currentSession.character !== character)) {
        await endSession();
      }
      if (currentSession && currentSession.productId === product.id) {
        var restored = await loadHistory(currentSession);
        if (restored) {
          setStatus("گفت‌وگوی قبلی همین محصول بازیابی شد.");
          return;
        }
        clearSavedSession();
      }
      if (!currentSession) await createSession(product, character);
    } catch (_error) {
      setStatus("گفت‌وگو در حال حاضر در دسترس نیست. کمی بعد دوباره تلاش کنید.");
    } finally {
      openingSession = false;
      input.disabled = !currentSession;
      sendButton.disabled = !currentSession;
    }
  }

  cards.forEach(function (card) {
    var productId = card.id.slice("product-".length);
    if (!uuidPattern.test(productId)) return;
    var heading = card.querySelector("h2");
    var productName = heading ? heading.textContent.trim() : "محصول";
    var button = document.createElement("button");
    button.type = "button";
    button.className = "rvx-chat-launch";
    button.textContent = "گفت‌وگو با حمید و هانا";
    button.addEventListener("click", function () {
      void openForProduct({ id: productId, name: productName });
    });
    card.appendChild(button);
  });

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    var message = input.value.trim();
    if (!message || !currentSession) return;
    input.disabled = true;
    sendButton.disabled = true;
    setStatus("در حال آماده‌سازی پاسخ…");
    try {
      var response = await api(
        "/api/public/storefront/marketing-sessions/" + encodeURIComponent(currentSession.sessionId) + "/messages",
        "POST",
        { message: message }
      );
      var data = await response.json();
      if (!response.ok) throw new Error(data && data.error ? data.error : "message_failed");
      appendMessage("buyer", message);
      appendMessage("assistant", data.reply);
      input.value = "";
      setStatus(data.mode === "safe_fallback"
        ? "پاسخ بر پایه اطلاعات ثبت‌شده ارائه شد."
        : "پاسخ آماده است.");
    } catch (_error) {
      setStatus("پیام ارسال نشد. اتصال را بررسی و دوباره تلاش کنید.");
    } finally {
      input.disabled = false;
      sendButton.disabled = false;
      input.focus();
    }
  });

  characterSelect.addEventListener("change", function () {
    if (!selectedProduct) return;
    void openForProduct(selectedProduct);
  });
  hideButton.addEventListener("click", function () { panel.hidden = true; });
  endButton.addEventListener("click", async function () {
    await endSession();
    setStatus("گفت‌وگو پایان یافت.");
  });
})();
