const OWNER = "hamidyaghobi70-beep";
const REPO = "infinyx";
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const $ = (id) => document.getElementById(id);
const fmtDate = (value) => {
  if (!value) return "زمان نامشخص";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "زمان نامشخص";
  return new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium", timeStyle: "medium" }).format(date);
};
const relativeDate = (value) => {
  if (!value) return "نامشخص";
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (!Number.isFinite(seconds)) return "نامشخص";
  if (seconds < 60) return "همین الان";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} دقیقه پیش`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} ساعت پیش`;
  return `${Math.floor(seconds / 86400)} روز پیش`;
};
const safeText = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[char]));
const shortSha = (sha) => String(sha ?? "").slice(0, 7);
async function getJson(path) {
  const response = await fetch(`${API}${path}`, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
  if (!response.ok) throw new Error(`GitHub پاسخ ${response.status} برگردوند.`);
  return response.json();
}
async function getAllOpenIssues() {
  const allItems = [];
  const pageSize = 100;
  for (let page = 1; page <= 10; page += 1) {
    const pageItems = await getJson(`/issues?state=open&per_page=${pageSize}&page=${page}`);
    allItems.push(...pageItems);
    if (pageItems.length < pageSize) return allItems.filter((item) => !item.pull_request);
  }
  return allItems.filter((item) => !item.pull_request);
}
function showNotice(message, tone = "ok") {
  const notice = $("status-notice");
  notice.className = `notice${tone === "error" ? " error" : tone === "warning" ? " warning" : ""}`;
  $("status-message").textContent = message;
}
function statusPill(run) {
  if (run.status !== "completed") return '<span class="status progress">● در حال اجرا</span>';
  if (run.conclusion === "success") return '<span class="status success">✓ موفق</span>';
  if (run.conclusion === "failure") return '<span class="status failure">! ناموفق</span>';
  if (run.conclusion === "cancelled") return '<span class="status neutral">لغوشده</span>';
  return `<span class="status neutral">${safeText(run.conclusion || "پایان‌یافته")}</span>`;
}
function renderPulls(items) {
  const root = $("pull-request-list");
  if (!items.length) { root.innerHTML = '<div class="empty">فعلاً درخواست تغییر بازی نداریم.</div>'; return; }
  root.innerHTML = items.slice(0, 8).map((item) => `
    <a class="list-item" href="${safeText(item.html_url)}" target="_blank" rel="noopener noreferrer">
      <span class="item-main"><span class="item-title">#${item.number} · ${safeText(item.title)}</span><span class="item-sub">${safeText(item.head?.ref)} ← ${safeText(item.base?.ref)} · آخرین تغییر: ${relativeDate(item.updated_at)}</span></span>
      <span class="item-side"><span class="status ${item.draft ? "neutral" : "progress"}">${item.draft ? "پیش‌نویس" : "در انتظار بررسی"}</span></span>
    </a>`).join("");
}
function renderIssues(items) {
  const root = $("issue-list");
  if (!items.length) { root.innerHTML = '<div class="empty">فعلاً کار بازی در فهرست ثبت نشده.</div>'; return; }
  root.innerHTML = items.slice(0, 6).map((item) => `
    <a class="list-item" href="${safeText(item.html_url)}" target="_blank" rel="noopener noreferrer">
      <span class="item-main"><span class="item-title">#${item.number} · ${safeText(item.title)}</span><span class="item-sub">${safeText((item.labels || []).slice(0,2).map((label) => label.name).join("، ") || "بدون برچسب")} · مسئول: ${safeText((item.assignees || []).map((person) => person.login).join("، ") || "تعیین نشده")} · ${relativeDate(item.updated_at)}</span></span>
      <span class="item-side"><span class="status neutral">باز</span></span>
    </a>`).join("");
}
function renderRuns(items) {
  const root = $("workflow-list");
  if (!items.length) { root.innerHTML = '<div class="empty">هنوز اجرای آزمایشی برای نمایش پیدا نشد.</div>'; $("latest-check-summary").textContent = "—"; return; }
  root.innerHTML = items.slice(0, 6).map((run) => `
    <a class="list-item" href="${safeText(run.html_url)}" target="_blank" rel="noopener noreferrer">
      <span class="item-main"><span class="item-title">${safeText(run.name)}</span><span class="item-sub">${safeText(run.head_branch)} · ${relativeDate(run.updated_at)}</span></span>
      <span class="item-side">${statusPill(run)}</span>
    </a>`).join("");
  const latest = items[0];
  $("latest-check-summary").textContent = latest.status !== "completed" ? "در حال اجرا" : latest.conclusion === "success" ? "موفق" : latest.conclusion === "failure" ? "نیازمند بررسی" : "پایان‌یافته";
}
function renderCommits(items) {
  const root = $("commit-list");
  if (!items.length) { root.innerHTML = '<div class="empty">تغییر تازه‌ای برای نمایش پیدا نشد.</div>'; return; }
  root.innerHTML = items.slice(0, 5).map((item) => {
    const message = item.commit?.message?.split("\n")[0] || "تغییر بدون توضیح";
    const date = item.commit?.author?.date;
    return `<a class="list-item" href="${safeText(item.html_url)}" target="_blank" rel="noopener noreferrer"><span class="item-main"><span class="item-title">${safeText(message)}</span><span class="item-sub">${safeText(item.commit?.author?.name || "توسعه‌دهنده")} · ${fmtDate(date)}</span></span><span class="item-side"><span class="status neutral">${shortSha(item.sha)}</span></span></a>`;
  }).join("");
  $("latest-commit-age").textContent = relativeDate(items[0].commit?.author?.date);
}
async function refreshDashboard() {
  const button = $("refresh-button");
  button.disabled = true;
  button.innerHTML = '<span aria-hidden="true">↻</span> دارم بررسی می‌کنم…';
  showNotice("دارم آخرین وضعیت پروژه رو از GitHub می‌گیرم…");
  try {
    const [pulls, issues, runs, commits] = await Promise.all([
      getJson("/pulls?state=open&per_page=100"),
      getAllOpenIssues(),
      getJson("/actions/runs?per_page=10"),
      getJson("/commits?per_page=5")
    ]);
    const realIssues = issues;
    const workflowRuns = runs.workflow_runs || [];
    $("open-pr-count").textContent = pulls.length === 100 ? "۱۰۰+" : pulls.length;
    $("open-issue-count").textContent = realIssues.length >= 1000 ? "۱۰۰۰+" : realIssues.length;
    renderPulls(pulls);
    renderIssues(realIssues);
    renderRuns(workflowRuns);
    renderCommits(commits);
    $("last-updated").textContent = `آخرین دریافت: ${fmtDate(new Date().toISOString())}`;
    showNotice("وضعیت با موفقیت از GitHub دریافت شد. برای دیدن تغییرهای تازه، هر وقت خواستی دوباره به‌روزرسانی کن.");
  } catch (error) {
    showNotice(`نتونستم اطلاعات زنده رو کامل بگیرم: ${error.message} از دکمه به‌روزرسانی دوباره امتحان کن.`, "error");
    for (const id of ["pull-request-list","issue-list","workflow-list","commit-list"]) {
      const node = $(id);
      if (node.querySelector(".skeleton")) node.innerHTML = '<div class="load-error">اطلاعات این بخش فعلاً دریافت نشد.</div>';
    }
  } finally {
    button.disabled = false;
    button.innerHTML = '<span aria-hidden="true">↻</span> به‌روزرسانی وضعیت';
  }
}
$("refresh-button").addEventListener("click", refreshDashboard);
refreshDashboard();
