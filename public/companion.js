(() => {
  const authState = document.getElementById("authState");
  const chat = document.getElementById("chat");
  const messages = document.getElementById("messages");
  const input = document.getElementById("messageInput");
  const form = document.getElementById("composer");
  const send = document.getElementById("sendButton");
  const status = document.getElementById("status");
  const title = document.getElementById("chatTitle");
  const choices = [...document.querySelectorAll("[data-character]")];
  let characterId = "rina";
  let csrfToken = "";
  let busy = false;
  let recentHistory = [];
  const names = { ario: "حمید", rina: "هانا" };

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
    recentHistory = [];
    addMessage("assistant", names[next] + " · همراه مجازی", next === "rina"
      ? "سلام دوست عزیزم. دوست داری درباره چی صحبت کنیم؟"
      : "سلام! بگو ببینم امروز چه موضوعی برای بررسی داریم؟");
  }
  for (const choice of choices) choice.addEventListener("click", () => selectCharacter(choice.dataset.character));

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
    busy = true;
    send.disabled = true;
    for (const choice of choices) choice.disabled = true;
    chat.setAttribute("aria-busy", "true");
    status.textContent = "در حال پاسخ‌گویی";
    addMessage("user", "شما", message);
    recentHistory.push({ role: "user", content: message });
    recentHistory = recentHistory.slice(-12);
    input.value = "";
    try {
      const response = await fetch("/api/companion/turn", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Infinyx-CSRF": csrfToken },
        body: JSON.stringify({ characterId, message, recentHistory: recentHistory.slice(0, -1) })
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
      recentHistory.push({ role: "assistant", content: result.reply });
      recentHistory = recentHistory.slice(-12);
      status.textContent = "آماده گفت‌وگو";
    } catch (error) {
      recentHistory = recentHistory.filter((item, index) => !(item.role === "user" && index === recentHistory.length - 1));
      if (!input.value) input.value = message;
      status.textContent = "ارسال ناموفق";
      addMessage("assistant", "پیام سامانه", error instanceof Error ? error.message : "خطای نامشخص");
    } finally {
      busy = false;
      send.disabled = false;
      for (const choice of choices) choice.disabled = false;
      chat.removeAttribute("aria-busy");
      input.focus();
    }
  });
  initialize();
})();
