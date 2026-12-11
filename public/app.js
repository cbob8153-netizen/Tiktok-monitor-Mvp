const $ = (selector) => document.querySelector(selector);
const homeView = $("#home-view");
const editorView = $("#editor-view");
const articleView = $("#article-view");
const loginDialog = $("#login-dialog");
const form = $("#story-form");
const fields = ["title", "summary", "category", "author", "script", "article"];
let isAdmin = false;
let stories = [];
let currentStory = null;
let deferredInstallPrompt = null;

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(showToast.timeout);
  showToast.timeout = setTimeout(() => toast.classList.remove("visible"), 2600);
}

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const data = response.status === 204 ? {} : await response.json();
  if (!response.ok) {
    if (response.status === 401) {
      isAdmin = false;
      updateSignInButtons();
    }
    throw new Error(data.error || "Something went wrong. Please try again.");
  }
  return data;
}

function updateSignInButtons() {
  $("#login-open").classList.toggle("hidden", isAdmin);
  $(".login-trigger")?.classList.toggle("hidden", isAdmin);
  $("#logout").classList.toggle("hidden", !isAdmin);
}

function routeTo(path, replace = false) {
  if (replace) history.replaceState({}, "", path);
  else history.pushState({}, "", path);
  renderRoute();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function loadPublicStories() {
  try {
    const published = await api("/api/stories");
    $("#story-count").textContent = `${published.length} ${published.length === 1 ? "story" : "stories"}`;
    $("#story-list").innerHTML = published.map((story) => `
      <a class="story-card" href="/story/${encodeURIComponent(story.slug)}" data-story-link="${escapeHtml(story.slug)}">
        <div class="story-image">${story.heroImage ? `<img src="${escapeHtml(story.heroImage)}" alt="">` : `<div class="image-placeholder"><span>FIELDNOTE</span><strong>${escapeHtml(story.category.toUpperCase())}</strong></div>`}<span class="category-pill">${escapeHtml(story.category)}</span></div>
        <div class="story-card-copy"><div class="story-meta">${escapeHtml(formatDate(story.publishedAt))}${story.author ? ` <span>·</span> By ${escapeHtml(story.author)}` : ""}</div><h3>${escapeHtml(story.title)}</h3><p>${escapeHtml(story.summary || plainText(story.article).slice(0, 150))}</p><span class="read-link">Read the story <span>↗</span></span></div>
      </a>`).join("");
    $("#empty-home").classList.toggle("hidden", published.length > 0);
  } catch (error) {
    $("#story-list").innerHTML = `<p class="error-text">${escapeHtml(error.message)}</p>`;
  }
}

function formatDate(value) {
  if (!value) return "Just published";
  return new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

function plainText(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

async function loadAdminStories() {
  stories = await api("/api/admin/stories");
  renderAdminStories();
  await Promise.all([loadStorageStatus(), loadTikTokStatus()]);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unavailable";
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

async function loadStorageStatus() {
  try {
    const storage = await api("/api/admin/storage");
    const usedPercent = storage.totalBytes ? Math.min(100, storage.appBytes / storage.totalBytes * 100) : 0;
    $("#storage-caption").textContent = `${formatBytes(storage.appBytes)} used by stories and uploads`;
    $("#storage-available").textContent = `${formatBytes(storage.availableBytes)} available`;
    $("#storage-meter-fill").style.width = `${usedPercent}%`;
  } catch (error) {
    $("#storage-caption").textContent = error.message;
    $("#storage-available").textContent = "";
  }
}

const privacyLabels = {
  PUBLIC_TO_EVERYONE: "Everyone",
  MUTUAL_FOLLOW_FRIENDS: "Friends",
  FOLLOWER_OF_CREATOR: "Followers",
  SELF_ONLY: "Only you"
};

async function loadTikTokStatus() {
  const status = $("#tiktok-status");
  const connect = $("#tiktok-connect");
  const actions = $("#tiktok-actions");
  connect.classList.add("hidden");
  actions.classList.add("hidden");
  try {
    const connection = await api("/api/admin/tiktok/status");
    if (!connection.configured) {
      status.textContent = "TikTok setup is needed in your hosting settings.";
      connect.classList.add("hidden");
      return;
    }
    if (!connection.connected) {
      status.textContent = "No TikTok account connected.";
      connect.classList.remove("hidden");
      return;
    }
    const creator = await api("/api/admin/tiktok/creator-info");
    status.textContent = creator.maxVideoDurationSeconds
      ? `Connected. TikTok allows videos up to ${creator.maxVideoDurationSeconds} seconds for this account.`
      : "TikTok account connected.";
    $("#tiktok-privacy").innerHTML = creator.privacyOptions.map((option) => `<option value="${escapeHtml(option)}">${escapeHtml(privacyLabels[option] || option.replaceAll("_", " ").toLowerCase())}</option>`).join("");
    const privateOption = creator.privacyOptions.includes("SELF_ONLY") ? "SELF_ONLY" : creator.privacyOptions[0];
    if (privateOption) $("#tiktok-privacy").value = privateOption;
    actions.classList.remove("hidden");
  } catch (error) {
    status.textContent = error.message;
    if (error.message.includes("Connect your TikTok")) connect.classList.remove("hidden");
  }
}

function renderAdminStories() {
  $("#draft-count").textContent = stories.length;
  const list = $("#editor-story-list");
  if (!stories.length) {
    list.innerHTML = `<div class="sidebar-empty"><span>✳</span><p>Your stories will show up here.</p><small>Start with a draft or publish your first article.</small></div>`;
    return;
  }
  list.innerHTML = stories.map((story) => `
    <button class="editor-story ${currentStory?.id === story.id ? "selected" : ""}" type="button" data-edit-id="${escapeHtml(story.id)}">
      <span class="story-status ${story.published ? "published" : ""}"><i></i>${story.published ? "Published" : "Draft"}</span>
      <strong>${escapeHtml(story.title)}</strong><small>Updated ${escapeHtml(formatDate(story.updatedAt))}</small>
    </button>`).join("");
}

function clearForm() {
  currentStory = null;
  form.reset();
  $("#story-id").value = "";
  $("#form-heading").textContent = "Start a new story";
  $("#save-status").textContent = "Not saved yet";
  $("#preview-headline").textContent = "Your story headline";
  $("#image-name").textContent = "Choose image";
  $("#video-name").textContent = "Choose video";
  $("#audio-name").textContent = "Choose audio";
  $("#tiktok-title").value = "";
  $("#editor-message").textContent = "";
  $("#studio-preview").classList.remove("duo");
  $("#studio-preview").classList.add("solo");
  renderAdminStories();
}

function fillForm(story) {
  currentStory = story;
  $("#story-id").value = story.id;
  fields.forEach((field) => { $(`#${field}`).value = story[field] || ""; });
  $(`input[name="presenter"][value="${story.presenter || "solo"}"]`).checked = true;
  $("#form-heading").textContent = story.published ? "Edit published story" : "Edit draft";
  $("#save-status").textContent = story.published ? "Published" : "Draft saved";
  $("#image-name").textContent = story.heroImage ? "Image uploaded" : "Choose image";
  $("#video-name").textContent = story.video ? "Video uploaded" : "Choose video";
  $("#audio-name").textContent = story.audio ? "Audio uploaded" : "Choose audio";
  $("#tiktok-title").value = story.title || "";
  $("#preview-headline").textContent = story.title || "Your story headline";
  $("#studio-preview").classList.toggle("duo", story.presenter === "duo");
  $("#studio-preview").classList.toggle("solo", story.presenter !== "duo");
  renderAdminStories();
  $("#editor-main")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function showPage({ home = false, editor = false, article = false } = {}) {
  homeView.classList.toggle("hidden", !home);
  editorView.classList.toggle("hidden", !editor);
  articleView.classList.toggle("hidden", !article);
}

async function renderRoute() {
  const match = location.pathname.match(/^\/story\/([^/]+)\/?$/);
  if (match) {
    showPage({ article: true });
    try {
      const story = await api(`/api/story/${encodeURIComponent(decodeURIComponent(match[1]))}`);
      renderArticle(story);
    } catch (error) {
      articleView.innerHTML = `<div class="not-found"><span class="eyebrow">404 / STORY NOT FOUND</span><h1>That story isn't here.</h1><p>${escapeHtml(error.message)}</p><a class="button button-dark" href="/" data-home-link>Back to the newsroom</a></div>`;
    }
    return;
  }
  if (location.pathname === "/edit") {
    if (!isAdmin) {
      routeTo("/", true);
      loginDialog.showModal();
      return;
    }
    showPage({ editor: true });
    try { await loadAdminStories(); } catch { }
    return;
  }
  showPage({ home: true });
  await loadPublicStories();
}

function renderArticle(story) {
  document.title = `${story.title} | Fieldnote`;
  const paragraphs = story.article.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
  articleView.innerHTML = `
    <a class="back-link" href="/" data-home-link>← All stories</a>
    <header class="article-header"><span class="category-pill">${escapeHtml(story.category)}</span><p class="article-date">${escapeHtml(formatDate(story.publishedAt))}${story.author ? ` <span>·</span> By ${escapeHtml(story.author)}` : ""}</p><h1>${escapeHtml(story.title)}</h1>${story.summary ? `<p class="article-deck">${escapeHtml(story.summary)}</p>` : ""}</header>
    ${story.heroImage ? `<figure class="article-hero"><img src="${escapeHtml(story.heroImage)}" alt="${escapeHtml(story.title)}"></figure>` : ""}
    ${story.video ? `<section class="article-media"><span class="eyebrow">WATCH</span><video controls playsinline preload="metadata" src="${escapeHtml(story.video)}"></video></section>` : ""}
    ${story.audio ? `<section class="article-media audio-card"><span class="eyebrow">LISTEN</span><audio controls preload="metadata" src="${escapeHtml(story.audio)}"></audio></section>` : ""}
    ${story.presenter === "duo" ? `<div class="article-studio duo"><span class="studio-live">FIELDNOTE / STUDIO</span><div class="studio-anchors"><div class="anchor"><span class="anchor-head"></span><span class="anchor-body"></span></div><div class="anchor second-anchor"><span class="anchor-head"></span><span class="anchor-body"></span></div></div><div class="lower-third"><span>FIELDNOTE NEWS</span><strong>${escapeHtml(story.title)}</strong></div></div>` : ""}
    <div class="article-body">${paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`).join("")}</div>
    <div class="share-panel"><div><span class="eyebrow">PASS IT ON</span><strong>Think someone should read this?</strong><small>Share the story with your community.</small></div><button class="button button-dark" id="share-story" type="button">Share story ↗</button></div>
    <a class="back-link bottom-back" href="/" data-home-link>← Back to all stories</a>`;
  $("#share-story").addEventListener("click", async () => {
    const shareData = { title: story.title, text: story.summary || story.title, url: location.href };
    try {
      if (navigator.share) await navigator.share(shareData);
      else {
        await navigator.clipboard.writeText(location.href);
        showToast("Story link copied.");
      }
    } catch (error) {
      if (error.name !== "AbortError") showToast("Could not share right now.");
    }
  });
}

function collectStory(published) {
  return {
    id: $("#story-id").value || undefined,
    title: $("#title").value,
    summary: $("#summary").value,
    category: $("#category").value,
    author: $("#author").value,
    script: $("#script").value,
    article: $("#article").value,
    presenter: $('input[name="presenter"]:checked').value,
    heroImage: currentStory?.heroImage || "",
    video: currentStory?.video || "",
    audio: currentStory?.audio || "",
    published
  };
}

async function uploadFile(input, kind, existingUrl) {
  const file = input.files[0];
  if (!file) return existingUrl || "";
  if (file.size > 250 * 1024 * 1024) throw new Error("Files must be 250 MB or smaller.");
  const result = await api("/api/admin/upload", {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-Media-Type": kind },
    body: file
  });
  return result.url;
}

async function saveStory(published) {
  const button = published ? $("#publish-story") : $("#save-draft");
  button.disabled = true;
  $("#editor-message").textContent = "Saving your story...";
  try {
    const story = collectStory(published);
    story.heroImage = await uploadFile($("#image-file"), "image", story.heroImage);
    story.video = await uploadFile($("#video-file"), "video", story.video);
    story.audio = await uploadFile($("#audio-file"), "audio", story.audio);
    const saved = await api("/api/admin/stories", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(story) });
    currentStory = saved;
    $("#story-id").value = saved.id;
    $("#form-heading").textContent = saved.published ? "Edit published story" : "Edit draft";
    $("#save-status").textContent = saved.published ? "Published" : "Draft saved";
    $("#editor-message").textContent = saved.published ? "Your story is live on the public website." : "Draft saved safely.";
    $("#image-file").value = "";
    $("#video-file").value = "";
    $("#audio-file").value = "";
    $("#image-name").textContent = saved.heroImage ? "Image uploaded" : "Choose image";
    $("#video-name").textContent = saved.video ? "Video uploaded" : "Choose video";
    $("#audio-name").textContent = saved.audio ? "Audio uploaded" : "Choose audio";
    await loadAdminStories();
    if (saved.published) {
      const shareUrl = `${location.origin}/story/${encodeURIComponent(saved.slug)}`;
      const shouldShare = confirm("Published! Copy the public story link to share it?");
      if (shouldShare) {
        try {
          await navigator.clipboard.writeText(shareUrl);
          showToast("Public link copied.");
        } catch {
          showToast(shareUrl);
        }
      }
    }
  } catch (error) {
    $("#editor-message").textContent = error.message;
    $("#editor-message").classList.add("error-text");
  } finally {
    button.disabled = false;
  }
}

$("#login-open").addEventListener("click", () => loginDialog.showModal());
document.querySelectorAll(".login-trigger").forEach((button) => button.addEventListener("click", () => loginDialog.showModal()));
$(".dialog-close").addEventListener("click", () => loginDialog.close());
$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("#login-error").textContent = "";
  try {
    await api("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: $("#password").value }) });
    isAdmin = true;
    $("#password").value = "";
    loginDialog.close();
    updateSignInButtons();
    routeTo("/edit");
  } catch (error) {
    $("#login-error").textContent = error.message;
  }
});

$("#logout").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  isAdmin = false;
  currentStory = null;
  updateSignInButtons();
  routeTo("/");
});

$("#tiktok-connect").addEventListener("click", async () => {
  const button = $("#tiktok-connect");
  button.disabled = true;
  try {
    const result = await api("/api/admin/tiktok/connect", { method: "POST" });
    location.assign(result.url);
  } catch (error) {
    $("#tiktok-status").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("#tiktok-disconnect").addEventListener("click", async () => {
  if (!confirm("Disconnect the TikTok account from this newsroom?")) return;
  try {
    await api("/api/admin/tiktok/disconnect", { method: "POST" });
    await loadTikTokStatus();
  } catch (error) {
    $("#tiktok-status").textContent = error.message;
  }
});

$("#tiktok-publish").addEventListener("click", async () => {
  if (!currentStory?.id) {
    showToast("Save this story before uploading it to TikTok.");
    return;
  }
  if (!currentStory.video && !$("#video-file").files[0]) {
    showToast("Choose and save a video before uploading it to TikTok.");
    return;
  }
  if ($("#video-file").files[0]) {
    showToast("Save the story first so its video is uploaded.");
    return;
  }
  const button = $("#tiktok-publish");
  button.disabled = true;
  $("#tiktok-status").textContent = "Uploading video to TikTok. Keep this page open…";
  try {
    const result = await api("/api/admin/tiktok/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storyId: currentStory.id,
        title: $("#tiktok-title").value,
        privacyLevel: $("#tiktok-privacy").value,
        disableComment: !$("#tiktok-comments").checked,
        disableDuet: !$("#tiktok-duet").checked,
        disableStitch: !$("#tiktok-stitch").checked
      })
    });
    $("#tiktok-status").textContent = `Video upload sent to TikTok (reference ${result.publishId}). TikTok may take a little while to process it.`;
    showToast("Video sent to TikTok.");
  } catch (error) {
    $("#tiktok-status").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

$("#new-story").addEventListener("click", clearForm);
$("#save-draft").addEventListener("click", () => saveStory(false));
form.addEventListener("submit", (event) => { event.preventDefault(); saveStory(true); });
$("#title").addEventListener("input", () => { $("#preview-headline").textContent = $("#title").value || "Your story headline"; });
document.querySelectorAll('input[name="presenter"]').forEach((input) => input.addEventListener("change", () => {
  const duo = input.value === "duo" && input.checked;
  $("#studio-preview").classList.toggle("duo", duo);
  $("#studio-preview").classList.toggle("solo", !duo);
}));

$("#format-script").addEventListener("click", () => {
  const script = $("#script").value.trim();
  if (!script) {
    $("#editor-message").textContent = "Add your script or notes first.";
    return;
  }
  $("#article").value = script.split(/\n\s*\n/).map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean).join("\n\n");
  $("#editor-message").classList.remove("error-text");
  $("#editor-message").textContent = "Formatted into article paragraphs. Review and edit before publishing.";
  $("#article").focus();
});

$("#image-file").addEventListener("change", () => { if ($("#image-file").files[0]) $("#image-name").textContent = $("#image-file").files[0].name; });
$("#video-file").addEventListener("change", () => { if ($("#video-file").files[0]) $("#video-name").textContent = $("#video-file").files[0].name; });
$("#audio-file").addEventListener("change", () => { if ($("#audio-file").files[0]) $("#audio-name").textContent = $("#audio-file").files[0].name; });

$("#editor-story-list").addEventListener("click", (event) => {
  const button = event.target.closest("[data-edit-id]");
  if (button) fillForm(stories.find((story) => story.id === button.dataset.editId));
});
$("#story-list").addEventListener("click", (event) => {
  const link = event.target.closest("[data-story-link]");
  if (link) {
    event.preventDefault();
    routeTo(link.getAttribute("href"));
  }
});
document.addEventListener("click", (event) => {
  const homeLink = event.target.closest("[data-home-link]");
  if (homeLink) {
    event.preventDefault();
    routeTo("/");
  }
});

window.addEventListener("popstate", renderRoute);
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $("#install-app").classList.remove("hidden");
});
$("#install-app").addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $("#install-app").classList.add("hidden");
});
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));

async function initialize() {
  try {
    await api("/api/admin/stories");
    isAdmin = true;
    updateSignInButtons();
  } catch { /* Public visitors are expected not to have an editor session. */ }
  await renderRoute();
  if (location.search.includes("tiktok=connected")) {
    history.replaceState({}, "", "/edit");
    showToast("TikTok account connected.");
  }
}

initialize();
