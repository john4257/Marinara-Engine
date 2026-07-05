// ──────────────────────────────────────────────
// Marinara Social Lite — installable extension
// ──────────────────────────────────────────────
// Pure client-side Twitter-style feed mounted into the running Marinara page.
// Stores posts/likes/comments in localStorage. Uses the engine's existing
// /api endpoints (no server-side changes required).
//
// AI post/reply generation works via a "scratch chat" trick:
// the extension creates one hidden chat per character in conversation mode,
// injects a brief writing prompt as a user message, calls /api/generate,
// reads back the assistant reply, then deletes both messages so the chat
// stays empty for next time.
//
// Limitations vs. the first-class feature module:
//   - No autonomous loop (only generates when the user clicks Generate)
//   - No cross-context bridge (the engine's prompt assembler is untouched)
//   - No multi-device sync (each browser has its own feed)
//   - No image attachments on AI posts
// ──────────────────────────────────────────────

const STORAGE_KEY = "marinara-social-lite-v1";
const SCRATCH_PREFIX = "marinara-social-lite-scratch:";
const SCRATCH_CHAT_NAME = "[social-lite] scratch";
const CSRF_HEADERS = { "Content-Type": "application/json", "x-marinara-csrf": "1" };

// ── Persistent state ───────────────────────────
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { posts: [], likes: {}, comments: {} };
    const parsed = JSON.parse(raw);
    return {
      posts: Array.isArray(parsed.posts) ? parsed.posts : [],
      likes: parsed.likes && typeof parsed.likes === "object" ? parsed.likes : {},
      comments: parsed.comments && typeof parsed.comments === "object" ? parsed.comments : {},
    };
  } catch {
    return { posts: [], likes: {}, comments: {} };
  }
}
function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn("[social-lite] Failed to persist state", err);
  }
}
const state = loadState();

// ── Helpers ─────────────────────────────────────
function uid() {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
function htmlEscape(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}
function formatRelative(iso) {
  const t = new Date(iso).getTime();
  if (!isFinite(t)) return iso;
  const diff = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diff < 45) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}
function parseCharName(data) {
  try {
    return (JSON.parse(data) || {}).name || "Unnamed";
  } catch { return "Unnamed"; }
}

// ── State mutations ────────────────────────────
function addPost(post) {
  state.posts.unshift(post);
  saveState();
}
function toggleLike(postId) {
  const set = new Set(state.likes[postId] || []);
  if (set.has("__user__")) set.delete("__user__"); else set.add("__user__");
  state.likes[postId] = Array.from(set);
  saveState();
}
function isLiked(postId) {
  return (state.likes[postId] || []).includes("__user__");
}
function likeCount(postId) {
  return (state.likes[postId] || []).length;
}
function addComment(postId, comment) {
  state.comments[postId] = state.comments[postId] || [];
  state.comments[postId].push(comment);
  saveState();
}
function getComments(postId) {
  return state.comments[postId] || [];
}

// ── Engine API plumbing ────────────────────────
let charactersCache = null;
async function fetchCharacters() {
  if (charactersCache) return charactersCache;
  const list = await marinara.apiFetch("/characters");
  charactersCache = Array.isArray(list) ? list.map((c) => ({
    id: c.id,
    name: parseCharName(c.data),
    avatarPath: c.avatarPath || null,
  })) : [];
  return charactersCache;
}

async function getScratchChat(characterId) {
  const key = `${SCRATCH_PREFIX}${characterId}`;
  const stored = localStorage.getItem(key);
  if (stored) {
    try {
      const existing = await marinara.apiFetch(`/chats/${stored}`);
      // marinara.apiFetch resolves on non-2xx too, returning the JSON error body.
      // Treat anything without an `id` as a stale reference and recreate.
      if (existing && existing.id) return stored;
    } catch {
      /* fall through to recreate */
    }
    localStorage.removeItem(key);
  }
  const chat = await marinara.apiFetch("/chats", {
    method: "POST",
    headers: CSRF_HEADERS,
    body: JSON.stringify({
      name: SCRATCH_CHAT_NAME,
      mode: "conversation",
      characterIds: [characterId],
    }),
  });
  const id = chat && chat.id;
  if (!id) {
    const detail = chat && chat.error ? `: ${chat.error}` : "";
    throw new Error(`Scratch chat creation failed${detail}`);
  }
  localStorage.setItem(key, id);
  return id;
}

async function postMessage(chatId, role, content) {
  return marinara.apiFetch(`/chats/${chatId}/messages`, {
    method: "POST",
    headers: CSRF_HEADERS,
    body: JSON.stringify({ role, content }),
  });
}
async function deleteMessage(chatId, messageId) {
  if (!messageId) return;
  try {
    await marinara.apiFetch(`/chats/${chatId}/messages/${messageId}`, {
      method: "DELETE",
      headers: CSRF_HEADERS,
    });
  } catch (err) {
    console.warn("[social-lite] Failed to clean up scratch message", err);
  }
}
async function listMessages(chatId) {
  const list = await marinara.apiFetch(`/chats/${chatId}/messages`);
  return Array.isArray(list) ? list : [];
}

async function runGeneration(chatId) {
  // /api/generate streams SSE — bypass apiFetch (which calls .json()) and read raw text.
  const res = await fetch("/api/generate", {
    method: "POST",
    headers: CSRF_HEADERS,
    credentials: "same-origin",
    body: JSON.stringify({ chatId, streaming: false }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Generate failed (${res.status}): ${detail.slice(0, 200)}`);
  }
  const text = await res.text();
  for (const block of text.split(/\n\n/)) {
    for (const line of block.split(/\n/)) {
      if (!line.startsWith("data:")) continue;
      try {
        const evt = JSON.parse(line.slice(5).trim());
        if (evt && evt.type === "error") throw new Error(evt.data || "Generation error");
      } catch (err) {
        if (err && err.message && err.message.startsWith("Generation error")) throw err;
      }
    }
  }
}

function cleanText(raw, hardLimit) {
  const trimmed = String(raw || "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  return hardLimit ? trimmed.slice(0, hardLimit) : trimmed;
}

async function generateWithCharacter(characterId, prompt, hardLimit) {
  const chatId = await getScratchChat(characterId);
  const seeded = await postMessage(chatId, "user", prompt);
  try {
    const beforeIds = new Set((await listMessages(chatId)).map((m) => m.id));
    await runGeneration(chatId);
    const after = await listMessages(chatId);
    const newAssistant = [...after]
      .reverse()
      .find((m) => m.role === "assistant" && !beforeIds.has(m.id));
    const content = newAssistant && newAssistant.content;
    // Clean up: remove both the steering user message and the assistant reply.
    if (newAssistant) await deleteMessage(chatId, newAssistant.id);
    return cleanText(content, hardLimit);
  } finally {
    if (seeded && seeded.id) await deleteMessage(chatId, seeded.id);
  }
}

async function generateAiPost(characterId, topicHint) {
  const topic = topicHint ? ` Topic: ${topicHint}.` : "";
  const prompt =
    `[OOC writing exercise — not part of an ongoing scene.] ` +
    `Write ONE short Twitter-style post in first-person, in character, under 280 characters. ` +
    `No surrounding quotation marks. No preface. No hashtags unless they would naturally appear.` +
    topic;
  return generateWithCharacter(characterId, prompt, 600);
}
async function generateAiReply(characterId, parentText) {
  const prompt =
    `[OOC writing exercise — not part of an ongoing scene.] ` +
    `On a Twitter-style social feed, the post you are replying to says: "${parentText.slice(0, 400)}". ` +
    `Write ONE short reply in first-person, in character, 1-2 sentences, under 240 characters. ` +
    `No surrounding quotation marks. No preface.`;
  return generateWithCharacter(characterId, prompt, 500);
}

// ── UI rendering ───────────────────────────────
const root = document.createElement("div");
root.id = "marinara-social-root";
document.body.appendChild(root);
marinara.onCleanup(() => root.remove());

const fab = document.createElement("button");
fab.id = "marinara-social-fab";
fab.type = "button";
fab.title = "Social Feed (lite)";
fab.textContent = "#";
document.body.appendChild(fab);
marinara.onCleanup(() => fab.remove());

const backdrop = document.createElement("div");
backdrop.id = "marinara-social-backdrop";
backdrop.classList.add("hidden");
backdrop.innerHTML = `
  <div id="marinara-social-modal" role="dialog" aria-modal="true" aria-label="Social Feed">
    <div class="ms-header">
      <div style="display:flex;align-items:center;">
        <h2>Social Feed</h2>
        <span class="ms-pill">lite</span>
      </div>
      <button type="button" class="ms-close" aria-label="Close" data-ms-close="1">&times;</button>
    </div>
    <div class="ms-body" data-ms-body="1"></div>
  </div>
`;
document.body.appendChild(backdrop);
marinara.onCleanup(() => backdrop.remove());

const bodyEl = backdrop.querySelector('[data-ms-body="1"]');

function openModal() {
  backdrop.classList.remove("hidden");
  void render();
}
function closeModal() {
  backdrop.classList.add("hidden");
}
fab.addEventListener("click", openModal);
backdrop.addEventListener("click", (e) => {
  if (e.target === backdrop) closeModal();
  const closeBtn = e.target && e.target.closest && e.target.closest('[data-ms-close="1"]');
  if (closeBtn) closeModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !backdrop.classList.contains("hidden")) closeModal();
});

function avatarMarkup(meta, sizeClass) {
  if (meta && meta.avatarPath) {
    return `<img class="ms-avatar ${sizeClass || ""}" src="${htmlEscape(meta.avatarPath)}" alt="" />`;
  }
  const initials = (meta && meta.name ? meta.name : "?").slice(0, 2).toUpperCase();
  return `<div class="ms-avatar ${sizeClass || ""}">${htmlEscape(initials)}</div>`;
}

function postMarkup(post, charactersById) {
  const isUser = !post.authorCharacterId;
  const meta = isUser
    ? { name: "You", avatarPath: null }
    : charactersById.get(post.authorCharacterId) || { name: "Character", avatarPath: null };
  const liked = isLiked(post.id);
  const comments = getComments(post.id);
  const commentsHtml = comments
    .map((c) => {
      const cMeta = c.authorCharacterId
        ? charactersById.get(c.authorCharacterId) || { name: "Character", avatarPath: null }
        : { name: "You", avatarPath: null };
      return `
        <div class="ms-comment">
          ${avatarMarkup(cMeta)}
          <div style="min-width:0;">
            <div><span class="ms-comment-name">${htmlEscape(cMeta.name)}</span>
              <span class="ms-time"> · ${formatRelative(c.createdAt)}</span></div>
            <div class="ms-comment-text">${htmlEscape(c.content)}</div>
          </div>
        </div>`;
    })
    .join("");
  return `
    <article class="ms-post" data-post-id="${htmlEscape(post.id)}">
      <header class="ms-post-header">
        ${avatarMarkup(meta)}
        <div class="ms-author">
          <div class="ms-author-name">${htmlEscape(meta.name)}${isUser ? '<span class="ms-author-handle"> · you</span>' : ""}</div>
          <div class="ms-author-handle">@${htmlEscape(meta.name.toLowerCase().replace(/\s+/g, ""))}</div>
        </div>
        <span class="ms-time">${formatRelative(post.createdAt)}</span>
      </header>
      <div class="ms-content">${htmlEscape(post.content)}</div>
      <div class="ms-actions">
        <button class="ms-action-btn ${liked ? "ms-liked" : ""}" data-action="like">
          ♥ <span>${likeCount(post.id)}</span>
        </button>
        <button class="ms-action-btn" data-action="toggle-comments">
          💬 <span>${comments.length}</span>
        </button>
        <button class="ms-action-btn" data-action="delete" title="Delete post" style="margin-left:auto;">✕</button>
      </div>
      <div class="ms-comments" data-comments-container hidden>
        ${commentsHtml || '<div class="ms-empty" style="padding:8px;">No replies yet.</div>'}
        <div class="ms-reply-composer">
          <textarea data-reply-text placeholder="Write a reply…"></textarea>
          <div class="ms-row" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <button class="ms-btn" data-action="reply-user">Reply</button>
            <span style="font-size:11px;color:var(--muted-foreground,#999);">or as</span>
            <select data-reply-character></select>
            <button class="ms-btn ms-ghost" data-action="reply-ai">✨ Generate</button>
          </div>
        </div>
      </div>
    </article>`;
}

function composerMarkup() {
  return `
    <section class="ms-composer">
      <textarea data-composer-text placeholder="What's happening?"></textarea>
      <div class="ms-row">
        <button class="ms-btn" data-action="post-user">Post</button>
        <span>or generate as</span>
        <select data-composer-character></select>
        <input type="text" data-composer-topic placeholder="Optional topic" />
        <button class="ms-btn ms-ghost" data-action="post-ai">✨ Generate</button>
      </div>
      <div class="ms-row" data-composer-status></div>
    </section>
    <div class="ms-banner">
      Lite extension · posts and likes live in this browser only. AI generation uses your default chat connection
      via a hidden scratch chat. For autonomous posting and cross-chat awareness, install the full feature branch.
    </div>
  `;
}

async function render() {
  const characters = await fetchCharacters();
  const charactersById = new Map(characters.map((c) => [c.id, c]));
  const characterOptions = characters
    .map((c) => `<option value="${htmlEscape(c.id)}">${htmlEscape(c.name)}</option>`)
    .join("");

  if (characters.length === 0) {
    bodyEl.innerHTML = `<div class="ms-empty">Create at least one character in Marinara to use the social feed.</div>`;
    return;
  }

  const postsHtml = state.posts.length
    ? state.posts.map((p) => postMarkup(p, charactersById)).join("")
    : `<div class="ms-empty">No posts yet. Write something above or generate a post for one of your characters.</div>`;

  bodyEl.innerHTML = `${composerMarkup()}${postsHtml}`;

  // Hydrate selects
  bodyEl.querySelectorAll("[data-composer-character], [data-reply-character]").forEach((el) => {
    el.innerHTML = characterOptions;
  });

  // Composer events
  bindComposer(charactersById);
  // Post-level events
  bindPostHandlers(charactersById);
}

function setStatus(msg, isError) {
  const el = bodyEl.querySelector("[data-composer-status]");
  if (!el) return;
  el.textContent = msg || "";
  el.style.color = isError ? "#f87171" : "var(--muted-foreground, #999)";
}

function bindComposer(charactersById) {
  const textEl = bodyEl.querySelector("[data-composer-text]");
  const charEl = bodyEl.querySelector("[data-composer-character]");
  const topicEl = bodyEl.querySelector("[data-composer-topic]");
  const userBtn = bodyEl.querySelector('[data-action="post-user"]');
  const aiBtn = bodyEl.querySelector('[data-action="post-ai"]');

  userBtn.addEventListener("click", () => {
    const content = (textEl.value || "").trim();
    if (!content) return;
    addPost({
      id: uid(),
      authorCharacterId: null,
      content,
      createdAt: new Date().toISOString(),
    });
    textEl.value = "";
    void render();
  });

  aiBtn.addEventListener("click", async () => {
    const characterId = charEl.value;
    if (!characterId) return;
    aiBtn.disabled = true;
    userBtn.disabled = true;
    setStatus("Generating post…");
    try {
      const content = await generateAiPost(characterId, (topicEl.value || "").trim() || undefined);
      if (!content) throw new Error("Empty response from generator");
      addPost({ id: uid(), authorCharacterId: characterId, content, createdAt: new Date().toISOString() });
      setStatus("");
      void render();
    } catch (err) {
      console.warn("[social-lite] AI post failed", err);
      setStatus(err && err.message ? err.message : "Generation failed", true);
    } finally {
      aiBtn.disabled = false;
      userBtn.disabled = false;
    }
  });
}

function bindPostHandlers(charactersById) {
  bodyEl.querySelectorAll(".ms-post").forEach((article) => {
    const postId = article.getAttribute("data-post-id");

    article.querySelector('[data-action="like"]').addEventListener("click", () => {
      toggleLike(postId);
      void render();
    });

    article.querySelector('[data-action="toggle-comments"]').addEventListener("click", () => {
      const c = article.querySelector("[data-comments-container]");
      c.hidden = !c.hidden;
    });

    article.querySelector('[data-action="delete"]').addEventListener("click", () => {
      const idx = state.posts.findIndex((p) => p.id === postId);
      if (idx >= 0) {
        state.posts.splice(idx, 1);
        delete state.likes[postId];
        delete state.comments[postId];
        saveState();
        void render();
      }
    });

    const replyText = article.querySelector("[data-reply-text]");
    const replyChar = article.querySelector("[data-reply-character]");
    const replyUserBtn = article.querySelector('[data-action="reply-user"]');
    const replyAiBtn = article.querySelector('[data-action="reply-ai"]');

    replyUserBtn.addEventListener("click", () => {
      const text = (replyText.value || "").trim();
      if (!text) return;
      addComment(postId, {
        id: uid(),
        authorCharacterId: null,
        content: text,
        createdAt: new Date().toISOString(),
      });
      replyText.value = "";
      void render();
    });

    replyAiBtn.addEventListener("click", async () => {
      const characterId = replyChar.value;
      const parent = state.posts.find((p) => p.id === postId);
      if (!characterId || !parent) return;
      replyAiBtn.disabled = true;
      replyUserBtn.disabled = true;
      const original = replyAiBtn.textContent;
      replyAiBtn.textContent = "Generating…";
      try {
        const content = await generateAiReply(characterId, parent.content);
        if (!content) throw new Error("Empty response from generator");
        addComment(postId, {
          id: uid(),
          authorCharacterId: characterId,
          content,
          createdAt: new Date().toISOString(),
        });
        void render();
      } catch (err) {
        console.warn("[social-lite] AI reply failed", err);
        alert(`Reply generation failed: ${err && err.message ? err.message : "unknown error"}`);
      } finally {
        replyAiBtn.disabled = false;
        replyUserBtn.disabled = false;
        replyAiBtn.textContent = original;
      }
    });
  });
}
