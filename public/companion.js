(() => {
  const authState = document.getElementById("authState");
  const chat = document.getElementById("chat");
  const messages = document.getElementById("messages");
  const input = document.getElementById("messageInput");
  const form = document.getElementById("composer");
  const send = document.getElementById("sendButton");
  const status = document.getElementById("status");
  const title = document.getElementById("chatTitle");
  const mic = document.getElementById("voiceInputButton");
  const voiceOutput = document.getElementById("voiceOutputToggle");
  const choices = [...document.querySelectorAll("[data-character]")];
  let characterId = "rina";
  let csrfToken = "";
  let busy = false;
  let recognition = null;
  let listening = false;
  const names = { ario: "حمید", rina: "هانا" };
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  async function loadCompanionPortraits() {
    const portraitImages = [...document.querySelectorAll("[data-companion-portrait]")];
    if (!portraitImages.length) return;
    try {
      const response = await fetch("/images/rinovyx-hamid-hana.jpg.base64", { cache: "force-cache", credentials: "same-origin" });
      if (!response.ok) throw new Error("portrait_unavailable");
      const encoded = (await response.text()).trim();
      if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) throw new Error("portrait_invalid");
      const source = "data:image/jpeg;base64," + encoded;
      for (const image of portraitImages) {
        image.src = source;
        image.addEventListener("error", () => { image.hidden = true; const fallback = image.parentElement?.querySelector(".avatar-fallback"); if (fallback) fallback.style.display = "grid"; }, { once: true });
      }
    } catch {
      for (const image of portraitImages) image.hidden = true;
      for (const fallback of document.querySelectorAll(".avatar-fallback")) fallback.style.display = "grid";
    }
  }
  loadCompanionPortraits();

  function speak(value) {
    if (!voiceOutput.checked || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(value);
    utterance.lang = "fa-IR";
    utterance.rate = 1;
    const voices = window.speechSynthesis.getVoices();
    const persianVoice = voices.find(voice => /^fa(-|_)/iu.test(voice.lang));
    if (persianVoice) utterance.voice = persianVoice;
    window.speechSynthesis.speak(utterance);
  }

  function addMessage(kind, label, value) {
    const node = document.createElement("div");
    node.className = "message " + kind;
    const caption = document.createElement("span");
    caption.className = "message-label";
    caption.textContent = label;
    const body = document.createElement("span");
    body.textContent = value;
    node.append(caption, body);
    messages.append(node);
    messages.scrollTop = messages.scrollHeight;
  }
  function selectCharacter(next) {
    characterId = next;
    for (const choice of choices) choice.setAttribute("aria-pressed", String(choice.dataset.character === next));
    title.textContent = "گفت‌وگو با " + names[next];
    messages.replaceChildren();
    addMessage("assistant", names[next] + " · همراه مجازی", next === "rina"
      ? "سلام دوست عزیزم. دوست داری درباره چی صحبت کنیم؟"
      : "سلام! بگو ببینم امروز چه موضوعی برای بررسی داریم؟");
  }
  for (const choice of choices) choice.addEventListener("click", () => selectCharacter(choice.dataset.character));

  if (!SpeechRecognition) {
    mic.disabled = true;
    mic.title = "تشخیص گفتار در این مرورگر پشتیبانی نمی‌شود";
    mic.setAttribute("aria-label", "تشخیص گفتار پشتیبانی نمی‌شود");
  } else {
    recognition = new SpeechRecognition();
    recognition.lang = "fa-IR";
    recognition.interimResults = false;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => {
      listening = true;
      mic.setAttribute("aria-pressed", "true");
      status.textContent = "در حال شنیدن";
    };
    recognition.onresult = event => {
      const transcript = event.results?.[0]?.[0]?.transcript;
      if (typeof transcript === "string" && transcript.trim()) {
        input.value = transcript.trim();
        input.focus();
        status.textContent = "گفتار به متن تبدیل شد؛ برای ارسال تأیید کن";
      }
    };
    recognition.onerror = event => {
      status.textContent = event.error === "not-allowed"
        ? "دسترسی میکروفن داده نشد"
        : "تشخیص گفتار ناموفق بود";
    };
    recognition.onend = () => {
      listening = false;
      mic.setAttribute("aria-pressed", "false");
      if (status.textContent === "در حال شنیدن") status.textContent = "آماده گفت‌وگو";
    };
    mic.addEventListener("click", () => {
      if (listening) recognition.stop();
      else {
        try { recognition.start(); }
        catch { status.textContent = "میکروفن فعلاً آماده نیست"; }
      }
    });
  }

  async function initialize() {
    try {
      const response = await fetch("/auth/session", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("session_unavailable");
      const session = await response.json();
      if (!session.authenticated || typeof session.csrfToken !== "string" || !session.csrfToken) {
        authState.hidden = false;
        return;
      }
      csrfToken = session.csrfToken;
      chat.hidden = false;
    } catch {
      authState.hidden = false;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || busy || !csrfToken) return;
    if (listening && recognition) recognition.stop();
    busy = true;
    send.disabled = true;
    mic.disabled = mic.disabled || false;
    for (const choice of choices) choice.disabled = true;
    chat.setAttribute("aria-busy", "true");
    status.textContent = "در حال پاسخ‌گویی";
    addMessage("user", "شما", message);
    input.value = "";
    const requestController = new AbortController();
    const requestTimeout = window.setTimeout(() => requestController.abort(), 45_000);
    try {
      const response = await fetch("/api/companion/turn", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Infinyx-CSRF": csrfToken },
        signal: requestController.signal,
        body: JSON.stringify({ characterId, message })
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        csrfToken = "";
        chat.hidden = true;
        authState.hidden = false;
        throw new Error("نشست شما پایان یافته است. دوباره وارد حساب شوید.");
      }
      if (!response.ok || typeof result.reply !== "string") {
        throw new Error(response.status === 429
          ? "تعداد پیام‌ها در این بازه زیاد شده است. کمی بعد دوباره امتحان کن."
          : "فعلاً امکان پاسخ‌گویی وجود ندارد. دوباره تلاش کن.");
      }
      addMessage("assistant", names[characterId] + " · همراه مجازی", result.reply);
      speak(result.reply);
      status.textContent = "آماده گفت‌وگو";
    } catch (error) {
      if (!input.value) input.value = message;
      status.textContent = "ارسال ناموفق";
      const messageText = error instanceof DOMException && error.name === "AbortError"
        ? "پاسخ‌گویی بیش از ۴۵ ثانیه طول کشید. پیام حفظ شده؛ دوباره تلاش کن."
        : error instanceof Error ? error.message : "خطای نامشخص";
      addMessage("assistant", "پیام سامانه", messageText);
    } finally {
      window.clearTimeout(requestTimeout);
      busy = false;
      send.disabled = false;
      for (const choice of choices) choice.disabled = false;
      chat.removeAttribute("aria-busy");
      input.focus();
    }
  });
  initialize();
})();