// ──────────────────────────────────────────────
// Storage: Social Simulation
// ──────────────────────────────────────────────
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { DB } from "../../db/connection.js";
import {
  socialComments,
  socialFeedMembers,
  socialFeeds,
  socialLikes,
  socialPosts,
} from "../../db/schema/index.js";
import { newId, now } from "../../utils/id-generator.js";
import {
  DEFAULT_SOCIAL_FEED_CONFIG,
  SOCIAL_USER_ACTOR,
  type SocialComment,
  type SocialFeed,
  type SocialFeedConfig,
  type SocialFeedMember,
  type SocialPost,
} from "@marinara-engine/shared";
import { logger } from "../../lib/logger.js";

type FeedRow = typeof socialFeeds.$inferSelect;
type PostRow = typeof socialPosts.$inferSelect;
type CommentRow = typeof socialComments.$inferSelect;
type MemberRow = typeof socialFeedMembers.$inferSelect;

function parseConfig(raw: string): SocialFeedConfig {
  try {
    const parsed = JSON.parse(raw) as Partial<SocialFeedConfig>;
    return { ...DEFAULT_SOCIAL_FEED_CONFIG, ...parsed };
  } catch (err) {
    logger.warn({ err }, "[social] Failed to parse feed config; using defaults");
    return { ...DEFAULT_SOCIAL_FEED_CONFIG };
  }
}

function mapFeed(row: FeedRow): SocialFeed {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    config: parseConfig(row.config),
    isRunning: row.isRunning === "true",
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapMember(row: MemberRow): SocialFeedMember {
  return {
    id: row.id,
    feedId: row.feedId,
    characterId: row.characterId,
    awarenessEnabled: row.awarenessEnabled === "true",
    createdAt: row.createdAt,
  };
}

function mapPost(row: PostRow): SocialPost {
  return {
    id: row.id,
    feedId: row.feedId,
    authorCharacterId: row.authorCharacterId,
    content: row.content,
    imagePath: row.imagePath,
    likeCount: row.likeCount,
    createdAt: row.createdAt,
  };
}

function mapComment(row: CommentRow): SocialComment {
  return {
    id: row.id,
    postId: row.postId,
    authorCharacterId: row.authorCharacterId,
    content: row.content,
    createdAt: row.createdAt,
  };
}

export function createSocialStorage(db: DB) {
  const getFeed = async (id: string): Promise<SocialFeed | null> => {
    const rows = await db.select().from(socialFeeds).where(eq(socialFeeds.id, id));
    const row = rows[0];
    return row ? mapFeed(row) : null;
  };

  return {
    getFeed,

    async listFeeds(): Promise<SocialFeed[]> {
      const rows = await db.select().from(socialFeeds).orderBy(desc(socialFeeds.updatedAt));
      return rows.map(mapFeed);
    },

    async createFeed(input: {
      name: string;
      description?: string;
      config?: Partial<SocialFeedConfig>;
    }): Promise<SocialFeed> {
      const id = newId();
      const timestamp = now();
      const merged: SocialFeedConfig = { ...DEFAULT_SOCIAL_FEED_CONFIG, ...(input.config ?? {}) };
      await db.insert(socialFeeds).values({
        id,
        name: input.name,
        description: input.description ?? "",
        config: JSON.stringify(merged),
        isRunning: "false",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      const feed = await getFeed(id);
      if (!feed) throw new Error("Failed to load feed after insert");
      return feed;
    },

    async updateFeed(
      id: string,
      data: { name?: string; description?: string; config?: Partial<SocialFeedConfig> },
    ): Promise<SocialFeed | null> {
      const existing = await getFeed(id);
      if (!existing) return null;
      const updateFields: Partial<typeof socialFeeds.$inferInsert> = { updatedAt: now() };
      if (data.name !== undefined) updateFields.name = data.name;
      if (data.description !== undefined) updateFields.description = data.description;
      if (data.config !== undefined) {
        const mergedConfig: SocialFeedConfig = { ...existing.config, ...data.config };
        updateFields.config = JSON.stringify(mergedConfig);
      }
      await db.update(socialFeeds).set(updateFields).where(eq(socialFeeds.id, id));
      return getFeed(id);
    },

    async setFeedRunning(id: string, running: boolean): Promise<SocialFeed | null> {
      await db
        .update(socialFeeds)
        .set({ isRunning: running ? "true" : "false", updatedAt: now() })
        .where(eq(socialFeeds.id, id));
      return getFeed(id);
    },

    async deleteFeed(id: string): Promise<void> {
      await db.delete(socialFeeds).where(eq(socialFeeds.id, id));
    },

    async listMembers(feedId: string): Promise<SocialFeedMember[]> {
      const rows = await db.select().from(socialFeedMembers).where(eq(socialFeedMembers.feedId, feedId));
      return rows.map(mapMember);
    },

    async replaceMembers(feedId: string, characterIds: string[]): Promise<SocialFeedMember[]> {
      const unique = Array.from(new Set(characterIds.filter((id) => id && id.length > 0)));
      const existing = await db.select().from(socialFeedMembers).where(eq(socialFeedMembers.feedId, feedId));
      const existingByChar = new Map(existing.map((row) => [row.characterId, row]));

      // Remove members no longer in the set.
      const keep = new Set(unique);
      const toRemove = existing.filter((row) => !keep.has(row.characterId));
      if (toRemove.length > 0) {
        await db.delete(socialFeedMembers).where(
          inArray(
            socialFeedMembers.id,
            toRemove.map((row) => row.id),
          ),
        );
      }

      // Add new members, preserving awareness flags for existing ones.
      const timestamp = now();
      for (const characterId of unique) {
        if (existingByChar.has(characterId)) continue;
        await db.insert(socialFeedMembers).values({
          id: newId(),
          feedId,
          characterId,
          awarenessEnabled: "true",
          createdAt: timestamp,
        });
      }

      return this.listMembers(feedId);
    },

    async updateMember(
      feedId: string,
      characterId: string,
      patch: { awarenessEnabled: boolean },
    ): Promise<SocialFeedMember | null> {
      await db
        .update(socialFeedMembers)
        .set({ awarenessEnabled: patch.awarenessEnabled ? "true" : "false" })
        .where(and(eq(socialFeedMembers.feedId, feedId), eq(socialFeedMembers.characterId, characterId)));
      const rows = await db
        .select()
        .from(socialFeedMembers)
        .where(and(eq(socialFeedMembers.feedId, feedId), eq(socialFeedMembers.characterId, characterId)));
      const row = rows[0];
      return row ? mapMember(row) : null;
    },

    async listAwareMemberFeedsForCharacter(characterId: string): Promise<string[]> {
      const rows = await db
        .select()
        .from(socialFeedMembers)
        .where(and(eq(socialFeedMembers.characterId, characterId), eq(socialFeedMembers.awarenessEnabled, "true")));
      return rows.map((row) => row.feedId);
    },

    async createPost(input: {
      feedId: string;
      authorCharacterId: string | null;
      content: string;
      imagePath?: string | null;
    }): Promise<SocialPost> {
      const id = newId();
      const timestamp = now();
      await db.insert(socialPosts).values({
        id,
        feedId: input.feedId,
        authorCharacterId: input.authorCharacterId,
        content: input.content,
        imagePath: input.imagePath ?? null,
        likeCount: 0,
        createdAt: timestamp,
      });
      // Touch the feed so it sorts to the top of the list.
      await db.update(socialFeeds).set({ updatedAt: timestamp }).where(eq(socialFeeds.id, input.feedId));
      return {
        id,
        feedId: input.feedId,
        authorCharacterId: input.authorCharacterId,
        content: input.content,
        imagePath: input.imagePath ?? null,
        likeCount: 0,
        createdAt: timestamp,
      };
    },

    async getPost(id: string): Promise<SocialPost | null> {
      const rows = await db.select().from(socialPosts).where(eq(socialPosts.id, id));
      const row = rows[0];
      return row ? mapPost(row) : null;
    },

    async listFeedPosts(
      feedId: string,
      opts: { cursor?: string | null; limit?: number } = {},
    ): Promise<{ posts: SocialPost[]; nextCursor: string | null }> {
      const limit = Math.max(1, Math.min(100, opts.limit ?? 25));
      const whereClause = opts.cursor
        ? and(eq(socialPosts.feedId, feedId), lt(socialPosts.createdAt, opts.cursor))
        : eq(socialPosts.feedId, feedId);
      const rows = await db
        .select()
        .from(socialPosts)
        .where(whereClause)
        .orderBy(desc(socialPosts.createdAt))
        .limit(limit + 1);
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      return {
        posts: sliced.map(mapPost),
        nextCursor: hasMore ? sliced[sliced.length - 1]!.createdAt : null,
      };
    },

    async listRecentPostsForCharacter(characterId: string, limit = 10): Promise<SocialPost[]> {
      const rows = await db
        .select()
        .from(socialPosts)
        .where(eq(socialPosts.authorCharacterId, characterId))
        .orderBy(desc(socialPosts.createdAt))
        .limit(limit);
      return rows.map(mapPost);
    },

    async listRecentFeedContext(feedId: string, limit = 12): Promise<SocialPost[]> {
      const rows = await db
        .select()
        .from(socialPosts)
        .where(eq(socialPosts.feedId, feedId))
        .orderBy(desc(socialPosts.createdAt))
        .limit(limit);
      return rows.map(mapPost);
    },

    async listCommentsForPosts(postIds: string[]): Promise<Record<string, SocialComment[]>> {
      if (postIds.length === 0) return {};
      const rows = await db
        .select()
        .from(socialComments)
        .where(inArray(socialComments.postId, postIds))
        .orderBy(asc(socialComments.createdAt));
      const map: Record<string, SocialComment[]> = {};
      for (const row of rows) {
        const list = map[row.postId] ?? (map[row.postId] = []);
        list.push(mapComment(row));
      }
      return map;
    },

    async createComment(input: {
      postId: string;
      authorCharacterId: string | null;
      content: string;
    }): Promise<SocialComment> {
      const id = newId();
      const timestamp = now();
      await db.insert(socialComments).values({
        id,
        postId: input.postId,
        authorCharacterId: input.authorCharacterId,
        content: input.content,
        createdAt: timestamp,
      });
      return { id, postId: input.postId, authorCharacterId: input.authorCharacterId, content: input.content, createdAt: timestamp };
    },

    async toggleLike(postId: string, actor: string): Promise<{ liked: boolean; count: number }> {
      const existing = await db
        .select()
        .from(socialLikes)
        .where(and(eq(socialLikes.postId, postId), eq(socialLikes.actor, actor)));
      let liked: boolean;
      if (existing.length > 0) {
        await db.delete(socialLikes).where(eq(socialLikes.id, existing[0]!.id));
        liked = false;
      } else {
        await db.insert(socialLikes).values({
          id: newId(),
          postId,
          actor,
          createdAt: now(),
        });
        liked = true;
      }
      const countRows = await db
        .select({ value: sql<number>`count(*)` })
        .from(socialLikes)
        .where(eq(socialLikes.postId, postId));
      const count = Number(countRows[0]?.value ?? 0);
      await db.update(socialPosts).set({ likeCount: count }).where(eq(socialPosts.id, postId));
      return { liked, count };
    },

    async listUserLikedPosts(postIds: string[]): Promise<Set<string>> {
      if (postIds.length === 0) return new Set();
      const rows = await db
        .select()
        .from(socialLikes)
        .where(and(inArray(socialLikes.postId, postIds), eq(socialLikes.actor, SOCIAL_USER_ACTOR)));
      return new Set(rows.map((row) => row.postId));
    },

    async listRunningFeeds(): Promise<SocialFeed[]> {
      const rows = await db.select().from(socialFeeds).where(eq(socialFeeds.isRunning, "true"));
      return rows.map(mapFeed);
    },
  };
}

export type SocialStorage = ReturnType<typeof createSocialStorage>;
