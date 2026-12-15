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
  let pendingTenantId = "";
  const pendingStorageKey = "rinovyx.hana.pending.v1";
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

  async function requestIdentityFor(message, tenantId) {
    const bytes = new TextEncoder().encode(JSON.stringify({ message, tenantId }));
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  }

  function persistPendingRequest() {
    try { sessionStorage.setItem(pendingStorageKey, JSON.stringify({ requestId: pendingRequestId, identity: pendingRequestIdentity, tenantId: pendingTenantId })); } catch { /* Idempotency still applies for this page lifetime. */ }
  }

  function clearPendingRequest() {
    pendingRequestId = "";
    pendingRequestIdentity = "";
    pendingTenantId = "";
    try { sessionStorage.removeItem(pendingStorageKey); } catch { /* Storage may be unavailable. */ }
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
      let savedPending = null;
      try { savedPending = JSON.parse(sessionStorage.getItem(pendingStorageKey) || "null"); } catch { savedPending = null; }
      if (savedPending && typeof savedPending.requestId === "string" && /^[0-9a-f-]{36}$/iu.test(savedPending.requestId) &&
          typeof savedPending.identity === "string" && /^[a-f0-9]{64}$/u.test(savedPending.identity) &&
          typeof savedPending.tenantId === "string" && workspaces.some(workspace => workspace.tenantId === savedPending.tenantId)) {
        selector.value = savedPending.tenantId;
        pendingRequestId = savedPending.requestId;
        pendingRequestIdentity = savedPending.identity;
        pendingTenantId = savedPending.tenantId;
      }
      activeTenantId = selector.value;
      selector.addEventListener("change", () => {
        activeTenantId = selector.value;
        if (pendingTenantId && pendingTenantId !== activeTenantId) clearPendingRequest();
      });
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
    busy = true;
    send.disabled = true;
    let requestIdentity;
    try { requestIdentity = await requestIdentityFor(message, activeTenantId); }
    catch {
      busy = false;
      send.disabled = false;
      status.textContent = "شناسهٔ امن درخواست ساخته نشد؛ دوباره تلاش کن.";
      return;
    }
    if (!pendingRequestId || pendingRequestIdentity !== requestIdentity || pendingTenantId !== activeTenantId) {
      clearPendingRequest();
      pendingRequestId = crypto.randomUUID();
      pendingRequestIdentity = requestIdentity;
      pendingTenantId = activeTenantId;
      persistPendingRequest();
    }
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
        clearPendingRequest();
        throw new Error("درخواست قبلی قبلاً ارسال شده یا در حال پردازش است؛ برای جلوگیری از اجرای تکراری، همان درخواست دوباره اجرا نشد.");
      }
      if (!response.ok || typeof result.reply !== "string" || result.engine !== "language-model") {
        throw new Error(response.status === 429
          ? "محدودیت موقت درخواست یا بودجه فعال شده است. کمی بعد دوباره امتحان کن."
          : "فعلاً امکان پاسخ‌گویی وجود ندارد. دوباره تلاش کن.");
      }
      clearPendingRequest();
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
