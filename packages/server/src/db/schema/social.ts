// ──────────────────────────────────────────────
// Schema: Social Simulation (Twitter-style feed)
// ──────────────────────────────────────────────
import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { characters } from "./characters.js";

export const socialFeeds = sqliteTable("social_feeds", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  /**
   * JSON-encoded `SocialFeedConfig`:
   * { tickMs, postRate, replyRate, likeRate, imageProb, topicHint }
   */
  config: text("config").notNull().default("{}"),
  /** "true" while the autonomous scheduler is active for this feed. */
  isRunning: text("is_running").notNull().default("false"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const socialFeedMembers = sqliteTable("social_feed_members", {
  id: text("id").primaryKey(),
  feedId: text("feed_id")
    .notNull()
    .references(() => socialFeeds.id, { onDelete: "cascade" }),
  characterId: text("character_id")
    .notNull()
    .references(() => characters.id, { onDelete: "cascade" }),
  /**
   * "true"/"false" — controls the cross-context bridge for this character in
   * this feed. When "true", social posts inform the character's other chats
   * AND recent chat events inform their next social post.
   */
  awarenessEnabled: text("awareness_enabled").notNull().default("true"),
  createdAt: text("created_at").notNull(),
});

export const socialPosts = sqliteTable("social_posts", {
  id: text("id").primaryKey(),
  feedId: text("feed_id")
    .notNull()
    .references(() => socialFeeds.id, { onDelete: "cascade" }),
  /** Null when the post was authored by the user. */
  authorCharacterId: text("author_character_id"),
  content: text("content").notNull().default(""),
  /** Relative gallery path (`feedId/filename.ext`) when the post has an image. */
  imagePath: text("image_path"),
  /** Denormalized like count to avoid COUNT() on every list. */
  likeCount: integer("like_count").notNull().default(0),
  createdAt: text("created_at").notNull(),
});

export const socialComments = sqliteTable("social_comments", {
  id: text("id").primaryKey(),
  postId: text("post_id")
    .notNull()
    .references(() => socialPosts.id, { onDelete: "cascade" }),
  /** Null when the comment was authored by the user. */
  authorCharacterId: text("author_character_id"),
  content: text("content").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const socialLikes = sqliteTable("social_likes", {
  id: text("id").primaryKey(),
  postId: text("post_id")
    .notNull()
    .references(() => socialPosts.id, { onDelete: "cascade" }),
  /** Character ID, or the literal "__user__" for human-actor likes. */
  actor: text("actor").notNull(),
  createdAt: text("created_at").notNull(),
});
