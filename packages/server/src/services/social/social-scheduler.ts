// ──────────────────────────────────────────────
// Social Simulation — Autonomous Scheduler
// ──────────────────────────────────────────────
// In-process timer-driven loop that picks one action per tick per feed.
// Per-feed mutex prevents overlapping ticks if generation is slow.
// On server boot we reactivate any feed marked `is_running='true'`.
// ──────────────────────────────────────────────
import type { FastifyInstance } from "fastify";
import type { CharacterData, SocialFeedConfig, SocialPost } from "@marinara-engine/shared";
import { logger } from "../../lib/logger.js";
import { createCharactersStorage } from "../storage/characters.storage.js";
import { createSocialStorage } from "../storage/social.storage.js";
import { generatePost, generateReply } from "./social-post-generator.js";
import { maybeGenerateImage } from "./social-image-generator.js";

const MIN_TICK_MS = 5_000;
const MAX_TICK_MS = 24 * 60 * 60 * 1000;

const timers = new Map<string, ReturnType<typeof setInterval>>();
const inflight = new Set<string>();

function clampTickMs(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 45_000;
  return Math.max(MIN_TICK_MS, Math.min(MAX_TICK_MS, Math.floor(value)));
}

function weightedPick<T extends string>(options: Array<{ kind: T; weight: number }>): T | null {
  const positive = options.filter((opt) => opt.weight > 0);
  if (positive.length === 0) return null;
  const total = positive.reduce((sum, opt) => sum + opt.weight, 0);
  let pick = Math.random() * total;
  for (const opt of positive) {
    pick -= opt.weight;
    if (pick <= 0) return opt.kind;
  }
  return positive[positive.length - 1]!.kind;
}

function parseCharacterData(raw: string): CharacterData | null {
  try {
    return JSON.parse(raw) as CharacterData;
  } catch {
    return null;
  }
}

interface FeedContext {
  feedId: string;
  config: SocialFeedConfig;
  memberCharacterIds: string[];
  awarenessByCharacterId: Map<string, boolean>;
  characterNames: Map<string, string>;
  characterData: Map<string, CharacterData>;
  recentPosts: SocialPost[];
}

async function loadFeedContext(app: FastifyInstance, feedId: string): Promise<FeedContext | null> {
  const storage = createSocialStorage(app.db);
  const feed = await storage.getFeed(feedId);
  if (!feed) return null;
  const members = await storage.listMembers(feedId);
  if (members.length === 0) return null;
  const chars = createCharactersStorage(app.db);
  const characterNames = new Map<string, string>();
  const characterData = new Map<string, CharacterData>();
  for (const member of members) {
    const row = await chars.getById(member.characterId);
    if (!row) continue;
    const data = parseCharacterData(row.data);
    if (!data) continue;
    characterNames.set(member.characterId, data.name);
    characterData.set(member.characterId, data);
  }
  if (characterData.size === 0) return null;
  const recentPosts = await storage.listRecentFeedContext(feedId, 12);
  return {
    feedId,
    config: feed.config,
    memberCharacterIds: Array.from(characterData.keys()),
    awarenessByCharacterId: new Map(members.map((m) => [m.characterId, m.awarenessEnabled])),
    characterNames,
    characterData,
    recentPosts,
  };
}

function pickActor(ctx: FeedContext, exclude?: string): string | null {
  const pool = exclude ? ctx.memberCharacterIds.filter((id) => id !== exclude) : ctx.memberCharacterIds;
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

async function doPost(app: FastifyInstance, ctx: FeedContext): Promise<void> {
  const storage = createSocialStorage(app.db);
  const actor = pickActor(ctx);
  if (!actor) return;
  const awareness = ctx.awarenessByCharacterId.get(actor) ?? false;
  const text = await generatePost({
    db: app.db,
    feedId: ctx.feedId,
    characterId: actor,
    recentPosts: ctx.recentPosts,
    characterNames: ctx.characterNames,
    awarenessEnabled: awareness,
    feedConfig: ctx.config,
  });
  if (!text) return;

  const image = await maybeGenerateImage({
    db: app.db,
    feedId: ctx.feedId,
    feedConfig: ctx.config,
    postText: text,
    character: ctx.characterData.get(actor) ?? null,
  });

  await storage.createPost({
    feedId: ctx.feedId,
    authorCharacterId: actor,
    content: text,
    imagePath: image,
  });
}

async function doReply(app: FastifyInstance, ctx: FeedContext): Promise<void> {
  const storage = createSocialStorage(app.db);
  if (ctx.recentPosts.length === 0) {
    await doPost(app, ctx);
    return;
  }
  // Prefer the most recent few posts but pick one at random for variety.
  const candidates = ctx.recentPosts.slice(0, 6);
  const parent = candidates[Math.floor(Math.random() * candidates.length)]!;
  const replier = pickActor(ctx, parent.authorCharacterId ?? undefined);
  if (!replier) return;
  const awareness = ctx.awarenessByCharacterId.get(replier) ?? false;
  const parentAuthorName = parent.authorCharacterId
    ? ctx.characterNames.get(parent.authorCharacterId) ?? "user"
    : "user";
  const text = await generateReply({
    db: app.db,
    characterId: replier,
    parentPost: parent,
    parentAuthorName,
    characterNames: ctx.characterNames,
    awarenessEnabled: awareness,
  });
  if (!text) return;
  await storage.createComment({ postId: parent.id, authorCharacterId: replier, content: text });
}

async function doLike(app: FastifyInstance, ctx: FeedContext): Promise<void> {
  const storage = createSocialStorage(app.db);
  if (ctx.recentPosts.length === 0) return;
  const candidates = ctx.recentPosts.slice(0, 10);
  const post = candidates[Math.floor(Math.random() * candidates.length)]!;
  const liker = pickActor(ctx, post.authorCharacterId ?? undefined);
  if (!liker) return;
  await storage.toggleLike(post.id, liker);
}

export async function tickFeed(app: FastifyInstance, feedId: string): Promise<void> {
  if (inflight.has(feedId)) return;
  inflight.add(feedId);
  try {
    const ctx = await loadFeedContext(app, feedId);
    if (!ctx) return;
    const action = weightedPick<"post" | "reply" | "like">([
      { kind: "post", weight: ctx.config.postRate },
      { kind: "reply", weight: ctx.config.replyRate },
      { kind: "like", weight: ctx.config.likeRate },
    ]);
    if (!action) return;
    if (action === "post") await doPost(app, ctx);
    else if (action === "reply") await doReply(app, ctx);
    else await doLike(app, ctx);
  } catch (err) {
    logger.warn({ err, feedId }, "[social] Tick failed");
  } finally {
    inflight.delete(feedId);
  }
}

export async function startFeed(app: FastifyInstance, feedId: string): Promise<void> {
  if (timers.has(feedId)) return;
  const storage = createSocialStorage(app.db);
  const feed = await storage.getFeed(feedId);
  if (!feed) return;
  const tickMs = clampTickMs(feed.config.tickMs);
  const handle = setInterval(() => {
    void tickFeed(app, feedId);
  }, tickMs);
  handle.unref?.();
  timers.set(feedId, handle);
  logger.info("[social] Started feed %s (tickMs=%d)", feedId, tickMs);
}

export function stopFeed(feedId: string): void {
  const handle = timers.get(feedId);
  if (!handle) return;
  clearInterval(handle);
  timers.delete(feedId);
  logger.info("[social] Stopped feed %s", feedId);
}

export function isFeedRunning(feedId: string): boolean {
  return timers.has(feedId);
}

export async function bootSocialScheduler(app: FastifyInstance): Promise<void> {
  try {
    const storage = createSocialStorage(app.db);
    const running = await storage.listRunningFeeds();
    for (const feed of running) {
      await startFeed(app, feed.id);
    }
    if (running.length > 0) {
      logger.info("[social] Reactivated %d running feed(s) on boot", running.length);
    }
  } catch (err) {
    logger.warn({ err }, "[social] Failed to boot scheduler");
  }
}
