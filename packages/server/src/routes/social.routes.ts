// ──────────────────────────────────────────────
// Routes: Social Simulation (Twitter-style feed)
// ──────────────────────────────────────────────
import type { FastifyInstance } from "fastify";
import { join } from "path";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import {
  SOCIAL_USER_ACTOR,
  socialCommentCreateSchema,
  socialFeedCreateSchema,
  socialFeedUpdateSchema,
  socialLikeToggleSchema,
  socialMemberUpdateSchema,
  socialMembersReplaceSchema,
  socialPostCreateSchema,
  type SocialComment,
  type SocialPost,
} from "@marinara-engine/shared";
import { createSocialStorage } from "../services/storage/social.storage.js";
import { createCharactersStorage } from "../services/storage/characters.storage.js";
import { generatePost, generateReply } from "../services/social/social-post-generator.js";
import { maybeGenerateImage } from "../services/social/social-image-generator.js";
import { bootSocialScheduler, startFeed, stopFeed, tickFeed } from "../services/social/social-scheduler.js";
import { DATA_DIR } from "../utils/data-dir.js";
import { newId } from "../utils/id-generator.js";
import { logger } from "../lib/logger.js";

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const GALLERY_DIR = join(DATA_DIR, "gallery");

function getCharacterName(data: string | null): string {
  if (!data) return "Character";
  try {
    const parsed = JSON.parse(data) as { name?: string };
    return parsed?.name?.trim() || "Character";
  } catch {
    return "Character";
  }
}

function hydratePostsWithComments(
  posts: SocialPost[],
  commentsByPost: Record<string, SocialComment[]>,
  likedSet: Set<string>,
): SocialPost[] {
  return posts.map((post) => ({
    ...post,
    comments: commentsByPost[post.id] ?? [],
    likedByUser: likedSet.has(post.id),
  }));
}

function saveUserImage(feedId: string, base64DataUrl: string): string | null {
  const match = base64DataUrl.match(/^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/i);
  if (!match) return null;
  const ext = match[1]!.toLowerCase().replace("jpeg", "jpg");
  const dir = join(GALLERY_DIR, feedId);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const filename = `${newId()}.${ext}`;
  writeFileSync(join(dir, filename), Buffer.from(match[2]!, "base64"));
  return `${feedId}/${filename}`;
}

async function buildCharacterNameMap(app: FastifyInstance, ids: string[]): Promise<Map<string, string>> {
  const chars = createCharactersStorage(app.db);
  const map = new Map<string, string>();
  for (const id of ids) {
    if (map.has(id)) continue;
    const row = await chars.getById(id);
    if (!row) continue;
    map.set(id, getCharacterName(row.data));
  }
  return map;
}

export async function socialRoutes(app: FastifyInstance) {
  const storage = createSocialStorage(app.db);

  // Best-effort: boot any already-running feeds when the route is registered.
  // The app.ts wiring also calls this, but doing it here keeps the route file
  // self-contained for tests / partial mounts.
  void bootSocialScheduler(app);

  // ── Feeds CRUD ─────────────────────────────────────────────────

  app.get("/feeds", async () => storage.listFeeds());

  app.post("/feeds", async (req, reply) => {
    const input = socialFeedCreateSchema.parse(req.body);
    const feed = await storage.createFeed({
      name: input.name,
      description: input.description,
      config: input.config,
    });
    if (input.characterIds && input.characterIds.length > 0) {
      await storage.replaceMembers(feed.id, input.characterIds);
    }
    return reply.status(201).send(feed);
  });

  app.get<{ Params: { id: string } }>("/feeds/:id", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    const feed = await storage.getFeed(req.params.id);
    if (!feed) return reply.status(404).send({ error: "Feed not found" });
    return feed;
  });

  app.patch<{ Params: { id: string } }>("/feeds/:id", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    const data = socialFeedUpdateSchema.parse(req.body);
    const feed = await storage.updateFeed(req.params.id, data);
    if (!feed) return reply.status(404).send({ error: "Feed not found" });
    // If the feed is currently running and tickMs changed, restart its timer.
    if (feed.isRunning && data.config?.tickMs !== undefined) {
      stopFeed(feed.id);
      await startFeed(app, feed.id);
    }
    return feed;
  });

  app.delete<{ Params: { id: string } }>("/feeds/:id", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    stopFeed(req.params.id);
    await storage.deleteFeed(req.params.id);
    return reply.status(204).send();
  });

  // ── Members ─────────────────────────────────────────────────

  app.get<{ Params: { id: string } }>("/feeds/:id/members", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    return storage.listMembers(req.params.id);
  });

  app.put<{ Params: { id: string } }>("/feeds/:id/members", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    const input = socialMembersReplaceSchema.parse(req.body);
    const members = await storage.replaceMembers(req.params.id, input.characterIds);
    return members;
  });

  app.patch<{ Params: { id: string; characterId: string } }>(
    "/feeds/:id/members/:characterId",
    async (req, reply) => {
      if (!ID_PATTERN.test(req.params.id) || !ID_PATTERN.test(req.params.characterId)) {
        return reply.status(404).send({ error: "Member not found" });
      }
      const input = socialMemberUpdateSchema.parse(req.body);
      const updated = await storage.updateMember(req.params.id, req.params.characterId, input);
      if (!updated) return reply.status(404).send({ error: "Member not found" });
      return updated;
    },
  );

  // ── Posts ─────────────────────────────────────────────────

  app.get<{ Params: { id: string }; Querystring: { cursor?: string; limit?: string } }>(
    "/feeds/:id/posts",
    async (req, reply) => {
      if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
      const limit = req.query.limit ? Math.max(1, Math.min(100, Number(req.query.limit) || 25)) : 25;
      const page = await storage.listFeedPosts(req.params.id, {
        cursor: req.query.cursor || null,
        limit,
      });
      const ids = page.posts.map((p) => p.id);
      const [commentsByPost, likedSet] = await Promise.all([
        storage.listCommentsForPosts(ids),
        storage.listUserLikedPosts(ids),
      ]);
      return {
        posts: hydratePostsWithComments(page.posts, commentsByPost, likedSet),
        nextCursor: page.nextCursor,
      };
    },
  );

  app.post<{ Params: { id: string } }>("/feeds/:id/posts", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    const input = socialPostCreateSchema.parse(req.body);
    const feed = await storage.getFeed(req.params.id);
    if (!feed) return reply.status(404).send({ error: "Feed not found" });

    if (input.kind === "user") {
      const imagePath = input.imageData ? saveUserImage(req.params.id, input.imageData) : null;
      const post = await storage.createPost({
        feedId: req.params.id,
        authorCharacterId: null,
        content: input.text,
        imagePath,
      });
      return reply.status(201).send(post);
    }

    // AI post — make sure the character is a member.
    const members = await storage.listMembers(req.params.id);
    const member = members.find((m) => m.characterId === input.characterId);
    if (!member) {
      return reply.status(400).send({ error: "Character is not a member of this feed" });
    }
    const recent = await storage.listRecentFeedContext(req.params.id, 12);
    const names = await buildCharacterNameMap(app, members.map((m) => m.characterId));
    const text = await generatePost({
      db: app.db,
      feedId: req.params.id,
      characterId: input.characterId,
      recentPosts: recent,
      characterNames: names,
      awarenessEnabled: member.awarenessEnabled,
      feedConfig: feed.config,
      topicHint: input.topicHint,
    });
    if (!text) return reply.status(502).send({ error: "Post generation failed" });

    const chars = createCharactersStorage(app.db);
    const charRow = await chars.getById(input.characterId);
    const charData = charRow ? safeParseCharacterData(charRow.data) : null;
    const image = input.withImage
      ? await maybeGenerateImage({
          db: app.db,
          feedId: req.params.id,
          feedConfig: feed.config,
          postText: text,
          character: charData,
          force: true,
        })
      : await maybeGenerateImage({
          db: app.db,
          feedId: req.params.id,
          feedConfig: feed.config,
          postText: text,
          character: charData,
        });

    const post = await storage.createPost({
      feedId: req.params.id,
      authorCharacterId: input.characterId,
      content: text,
      imagePath: image,
    });
    return reply.status(201).send(post);
  });

  // ── Comments ─────────────────────────────────────────────────

  app.post<{ Params: { postId: string } }>("/posts/:postId/comments", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.postId)) return reply.status(404).send({ error: "Post not found" });
    const input = socialCommentCreateSchema.parse(req.body);
    const post = await storage.getPost(req.params.postId);
    if (!post) return reply.status(404).send({ error: "Post not found" });

    if (input.kind === "user") {
      const comment = await storage.createComment({
        postId: req.params.postId,
        authorCharacterId: null,
        content: input.text,
      });
      return reply.status(201).send(comment);
    }

    const members = await storage.listMembers(post.feedId);
    const member = members.find((m) => m.characterId === input.characterId);
    if (!member) {
      return reply.status(400).send({ error: "Character is not a member of this feed" });
    }
    const names = await buildCharacterNameMap(app, members.map((m) => m.characterId));
    const parentAuthorName = post.authorCharacterId
      ? names.get(post.authorCharacterId) ?? "user"
      : "user";
    const text = await generateReply({
      db: app.db,
      characterId: input.characterId,
      parentPost: post,
      parentAuthorName,
      characterNames: names,
      awarenessEnabled: member.awarenessEnabled,
    });
    if (!text) return reply.status(502).send({ error: "Reply generation failed" });
    const comment = await storage.createComment({
      postId: req.params.postId,
      authorCharacterId: input.characterId,
      content: text,
    });
    return reply.status(201).send(comment);
  });

  // ── Likes ─────────────────────────────────────────────────

  app.post<{ Params: { postId: string } }>("/posts/:postId/like", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.postId)) return reply.status(404).send({ error: "Post not found" });
    const input = socialLikeToggleSchema.parse(req.body);
    const post = await storage.getPost(req.params.postId);
    if (!post) return reply.status(404).send({ error: "Post not found" });
    const actor = input.actor === "user" ? SOCIAL_USER_ACTOR : input.actor;
    const result = await storage.toggleLike(req.params.postId, actor);
    return result;
  });

  // ── Scheduler Controls ─────────────────────────────────────

  app.post<{ Params: { id: string } }>("/feeds/:id/start", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    const feed = await storage.setFeedRunning(req.params.id, true);
    if (!feed) return reply.status(404).send({ error: "Feed not found" });
    await startFeed(app, req.params.id);
    return feed;
  });

  app.post<{ Params: { id: string } }>("/feeds/:id/stop", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    stopFeed(req.params.id);
    const feed = await storage.setFeedRunning(req.params.id, false);
    if (!feed) return reply.status(404).send({ error: "Feed not found" });
    return feed;
  });

  app.post<{ Params: { id: string } }>("/feeds/:id/tick", async (req, reply) => {
    if (!ID_PATTERN.test(req.params.id)) return reply.status(404).send({ error: "Feed not found" });
    const feed = await storage.getFeed(req.params.id);
    if (!feed) return reply.status(404).send({ error: "Feed not found" });
    try {
      await tickFeed(app, req.params.id);
      return { ok: true };
    } catch (err) {
      logger.warn({ err, feedId: req.params.id }, "[social] Manual tick failed");
      return reply.status(500).send({ error: "Tick failed" });
    }
  });
}

function safeParseCharacterData(raw: string) {
  try {
    return JSON.parse(raw) as import("@marinara-engine/shared").CharacterData;
  } catch {
    return null;
  }
}
