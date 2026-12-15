(() => {
  const authState = document.getElementById("authState");
  const chat = document.getElementById("chat");
  const messages = document.getElementById("messages");
  const input = document.getElementById("messageInput");
  const form = document.getElementById("composer");
  const send = document.getElementById("sendButton");
  const status = document.getElementById("status");
  let csrfToken = "";
  let busy = false;
  let activeTenantId = "";
  let pendingRequestId = "";
  let pendingRequestIdentity = "";
  const history = [];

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
      const workspaceResponse = await fetch("/api/workspaces", { credentials: "same-origin", cache: "no-store" });
      if (!workspaceResponse.ok) throw new Error("workspace_unavailable");
      const workspaceData = await workspaceResponse.json();
      const workspaces = Array.isArray(workspaceData.workspaces) ? workspaceData.workspaces : [];
      const selector = document.getElementById("workspaceSelect");
      if (!workspaces.length) throw new Error("no_workspace");
      for (const workspace of workspaces) {
        if (typeof workspace.tenantId !== "string" || typeof workspace.name !== "string") continue;
        const option = document.createElement("option"); option.value = workspace.tenantId; option.textContent = workspace.name; selector.append(option);
      }
      activeTenantId = selector.value;
      selector.addEventListener("change", () => { activeTenantId = selector.value; });
      selector.hidden = workspaces.length < 2;
      chat.hidden = false;
      status.textContent = "ورود امن برقرار است";
    } catch {
      authState.hidden = false;
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message || busy || !csrfToken || !activeTenantId) return;
    const requestIdentity = JSON.stringify({ message, tenantId: activeTenantId });
    if (!pendingRequestId || pendingRequestIdentity !== requestIdentity) {
      pendingRequestId = crypto.randomUUID();
      pendingRequestIdentity = requestIdentity;
    }
    busy = true;
    send.disabled = true;
    chat.setAttribute("aria-busy", "true");
    status.textContent = "هانا در حال پاسخ‌گویی است";
    addMessage("user", "شما", message);
    input.value = "";
    try {
      const response = await fetch("/api/companion/turn", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Infinyx-CSRF": csrfToken },
        body: JSON.stringify({ characterId: "hana", message, recentHistory: history.slice(-12), tenantId: activeTenantId, requestId: pendingRequestId })
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401 || response.status === 403) {
        csrfToken = "";
        chat.hidden = true;
        authState.hidden = false;
        throw new Error("نشست شما پایان یافته است. دوباره وارد حساب شوید.");
      }
      if (response.status === 503 && result.error === "companion_model_not_configured") {
        throw new Error("اتصال مدل زبانی هنوز روی سرور فعال نشده است؛ برای جلوگیری از نمایش پاسخ ساختگی، فعلاً پاسخی تولید نمی‌کنم.");
      }
      if (response.status === 409) {
        pendingRequestId = "";
        pendingRequestIdentity = "";
        throw new Error("درخواست قبلی قبلاً ارسال شده یا در حال پردازش است؛ برای جلوگیری از اجرای تکراری، همان درخواست دوباره اجرا نشد.");
      }
      if (!response.ok || typeof result.reply !== "string" || result.engine !== "language-model") {
        throw new Error(response.status === 429
          ? "محدودیت موقت درخواست یا بودجه فعال شده است. کمی بعد دوباره امتحان کن."
          : "فعلاً امکان پاسخ‌گویی وجود ندارد. دوباره تلاش کن.");
      }
      pendingRequestId = "";
      pendingRequestIdentity = "";
      addMessage("assistant", "هانا · مدل زبانی", result.reply);
      history.push({ role: "user", content: message }, { role: "assistant", content: result.reply });
      if (history.length > 12) history.splice(0, history.length - 12);
      status.textContent = "پاسخ از مدل زبانی دریافت شد";
    } catch (error) {
      if (!input.value) input.value = message;
      status.textContent = "اتصال آماده نیست";
      addMessage("assistant", "پیام سامانه", error instanceof Error ? error.message : "خطای نامشخص");
    } finally {
      busy = false;
      send.disabled = false;
      chat.removeAttribute("aria-busy");
      input.focus();
    }
  });
  initialize();
})();
