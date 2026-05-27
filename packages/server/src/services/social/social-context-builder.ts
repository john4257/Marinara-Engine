// ──────────────────────────────────────────────
// Social Simulation — Cross-Context Bridge Helpers
// ──────────────────────────────────────────────
// Two pure-ish helpers that summarize:
//   1. A character's recent social-media activity, for injection into chats.
//   2. A character's recent chat involvement, for steering autonomous posts.
//
// Both are gated upstream by the `awareness_enabled` flag on `social_feed_members`.
// ──────────────────────────────────────────────
import { and, desc, eq, like, or, sql } from "drizzle-orm";
import type { DB } from "../../db/connection.js";
import { chats, messages, socialPosts, socialComments, socialFeedMembers } from "../../db/schema/index.js";

const MAX_SUMMARY_CHARS = 220;

function trim(text: string, limit = MAX_SUMMARY_CHARS): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= limit) return collapsed;
  return `${collapsed.slice(0, limit - 1)}…`;
}

function formatTimestamp(iso: string): string {
  // Cheap "YYYY-MM-DD HH:MM" without pulling a date lib.
  return iso.replace("T", " ").slice(0, 16);
}

/**
 * Returns a compact summary of the character's recent social posts and comments,
 * across feeds where `awareness_enabled = 'true'`. Empty string when nothing.
 */
export async function getRecentSocialActivityForCharacter(
  db: DB,
  characterId: string,
  opts: { limit?: number } = {},
): Promise<string> {
  const limit = Math.max(1, Math.min(30, opts.limit ?? 10));

  // Find feeds where this character has the bridge enabled.
  const memberships = await db
    .select()
    .from(socialFeedMembers)
    .where(and(eq(socialFeedMembers.characterId, characterId), eq(socialFeedMembers.awarenessEnabled, "true")));
  if (memberships.length === 0) return "";
  const feedIds = new Set(memberships.map((row) => row.feedId));

  const postRows = await db
    .select()
    .from(socialPosts)
    .where(eq(socialPosts.authorCharacterId, characterId))
    .orderBy(desc(socialPosts.createdAt))
    .limit(limit);
  const recentPosts = postRows.filter((row) => feedIds.has(row.feedId));

  const commentRows = await db
    .select()
    .from(socialComments)
    .where(eq(socialComments.authorCharacterId, characterId))
    .orderBy(desc(socialComments.createdAt))
    .limit(limit);

  if (recentPosts.length === 0 && commentRows.length === 0) return "";

  const lines: string[] = [];
  for (const post of recentPosts.slice(0, limit)) {
    lines.push(`[${formatTimestamp(post.createdAt)}] Posted: "${trim(post.content)}"`);
  }
  for (const comment of commentRows.slice(0, Math.max(0, limit - recentPosts.length))) {
    lines.push(`[${formatTimestamp(comment.createdAt)}] Replied: "${trim(comment.content)}"`);
  }
  return lines.join("\n");
}

/**
 * Returns a compact summary of recent chat events the character was involved in,
 * to seed autonomous social posts. Uses the `messages` table directly (cheap)
 * and looks at chats whose `character_ids` JSON includes the character id.
 */
export async function getRecentChatEventsForCharacter(
  db: DB,
  characterId: string,
  opts: { limit?: number } = {},
): Promise<string> {
  const limit = Math.max(1, Math.min(20, opts.limit ?? 6));

  // Step 1: chats that include this character.
  // The column stores a JSON array of strings; we accept a couple of likely
  // shapes (`"id"`, `id"`) so quoting variations don't break the match.
  const quotedId = `%"${characterId}"%`;
  const chatRows = await db
    .select({ id: chats.id, name: chats.name, mode: chats.mode })
    .from(chats)
    .where(like(chats.characterIds, quotedId))
    .orderBy(desc(chats.updatedAt))
    .limit(20);
  if (chatRows.length === 0) return "";

  const chatIds = chatRows.map((row) => row.id);
  if (chatIds.length === 0) return "";

  // Step 2: pull recent messages from those chats. We collect both
  // assistant-as-character lines and adjacent user lines so the summary has
  // some context, not just the character's own utterances.
  const msgRows = await db
    .select({
      id: messages.id,
      chatId: messages.chatId,
      role: messages.role,
      characterId: messages.characterId,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      and(
        sql`${messages.chatId} IN (${sql.join(chatIds.map((id) => sql`${id}`), sql`, `)})`,
        or(eq(messages.characterId, characterId), eq(messages.role, "user")),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(limit * 3);

  if (msgRows.length === 0) return "";

  const chatNameById = new Map(chatRows.map((row) => [row.id, row.name]));
  const lines: string[] = [];
  // Iterate oldest-to-newest within the slice so the LLM reads in chronological order.
  for (const row of msgRows.slice(0, limit).reverse()) {
    const who = row.role === "user" ? "User" : "You";
    const where = chatNameById.get(row.chatId) ?? "a recent chat";
    lines.push(`[${formatTimestamp(row.createdAt)} • ${where}] ${who}: "${trim(row.content)}"`);
  }
  return lines.join("\n");
}
