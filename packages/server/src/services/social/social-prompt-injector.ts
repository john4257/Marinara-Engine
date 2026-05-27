// ──────────────────────────────────────────────
// Social Simulation — Prompt Injection Bridge
// ──────────────────────────────────────────────
// Direction A (Social → Chats): builds a system-message block summarizing
// the participating characters' recent social-media activity, gated by the
// per-member `awareness_enabled` flag. Used by the chat generation pipeline
// to prepend the block to the already-assembled LLM messages.
// ──────────────────────────────────────────────
import type { ChatMLMessage } from "@marinara-engine/shared";
import type { DB } from "../../db/connection.js";
import { createCharactersStorage } from "../storage/characters.storage.js";
import { getRecentSocialActivityForCharacter } from "./social-context-builder.js";
import { logger } from "../../lib/logger.js";

function getCharacterName(raw: string | null | undefined): string {
  if (!raw) return "Character";
  try {
    const parsed = JSON.parse(raw) as { name?: string };
    return parsed?.name?.trim() || "Character";
  } catch {
    return "Character";
  }
}

/**
 * Resolves recent social-media activity for each character participating in
 * the chat. Returns null when no character has a bridge-enabled feed or no
 * social activity exists.
 */
export async function buildSocialActivitySystemMessage(
  db: DB,
  characterIds: string[],
): Promise<string | null> {
  if (characterIds.length === 0) return null;
  const chars = createCharactersStorage(db);
  const blocks: string[] = [];
  for (const characterId of characterIds) {
    try {
      const activity = await getRecentSocialActivityForCharacter(db, characterId, { limit: 8 });
      if (!activity) continue;
      const row = await chars.getById(characterId);
      const name = getCharacterName(row?.data ?? null);
      blocks.push(`<social_activity character="${name}">\n${activity}\n</social_activity>`);
    } catch (err) {
      logger.debug({ err, characterId }, "[social] Failed to load activity for character");
    }
  }
  if (blocks.length === 0) return null;
  return [
    "The following are recent posts the character(s) have made on a social-media feed.",
    "Treat them as in-character backstory. Reference them only if it feels natural in the current conversation; do not quote them verbatim.",
    "",
    ...blocks,
  ].join("\n");
}

/**
 * Prepends the social-activity system message into `messages` immediately
 * after the leading system messages (so it sits alongside character cards,
 * not at the very top before all the framing system prompts). Mutates the
 * array in place and returns it.
 */
export function injectSocialActivityIntoMessages(
  messages: ChatMLMessage[],
  systemMessage: string,
): ChatMLMessage[] {
  if (!systemMessage) return messages;
  // Find the boundary between leading system messages and the first
  // non-system message. The bridge content slots in just before that.
  let insertAt = 0;
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i]?.role === "system") {
      insertAt = i + 1;
      continue;
    }
    break;
  }
  messages.splice(insertAt, 0, { role: "system", content: systemMessage, contextKind: "prompt" });
  return messages;
}
