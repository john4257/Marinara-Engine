// ──────────────────────────────────────────────
// Social Simulation — Post Generator (LLM)
// ──────────────────────────────────────────────
import type { CharacterData, SocialFeedConfig, SocialPost } from "@marinara-engine/shared";
import type { DB } from "../../db/connection.js";
import { logger } from "../../lib/logger.js";
import { createCharactersStorage } from "../storage/characters.storage.js";
import { createConnectionsStorage } from "../storage/connections.storage.js";
import { createLLMProvider } from "../llm/provider-registry.js";
import type { ChatMessage } from "../llm/base-provider.js";
import { getRecentChatEventsForCharacter } from "./social-context-builder.js";

const POST_MAX_TOKENS = 200;
const REPLY_MAX_TOKENS = 160;

function parseCharacterData(raw: string): CharacterData | null {
  try {
    return JSON.parse(raw) as CharacterData;
  } catch {
    return null;
  }
}

function trim(text: string, limit: number): string {
  const collapsed = text.trim();
  if (collapsed.length <= limit) return collapsed;
  return collapsed.slice(0, limit - 1) + "…";
}

function formatRecentPosts(recent: SocialPost[], charNameById: Map<string, string>): string {
  if (recent.length === 0) return "The timeline is empty.";
  // Oldest first so it reads in chronological order.
  return recent
    .slice()
    .reverse()
    .map((post) => {
      const who = post.authorCharacterId
        ? charNameById.get(post.authorCharacterId) ?? "Someone"
        : "User";
      return `@${who}: ${trim(post.content, 240)}`;
    })
    .join("\n");
}

async function resolveLLMConnection(db: DB) {
  const conns = createConnectionsStorage(db);
  // Prefer the agent-default; fall back to the global default.
  const agentDefault = await conns.getDefaultForAgents();
  if (agentDefault && agentDefault.provider !== "image_generation") {
    return agentDefault;
  }
  const globalDefault = await conns.getDefault();
  if (globalDefault && globalDefault.provider !== "image_generation") {
    return conns.getWithKey(globalDefault.id);
  }
  return null;
}

async function generateLLM(
  db: DB,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number,
): Promise<string | null> {
  const conn = await resolveLLMConnection(db);
  if (!conn) {
    logger.warn("[social] No LLM connection configured; skipping generation");
    return null;
  }
  const provider = createLLMProvider(
    conn.provider,
    conn.baseUrl,
    conn.apiKey,
    conn.maxContext,
    conn.openrouterProvider ?? null,
    conn.maxTokensOverride ?? null,
    conn.claudeFastMode === "true",
  );
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt, contextKind: "prompt" },
  ];
  try {
    const result = await provider.chatComplete(messages, {
      model: conn.model,
      maxTokens,
      temperature: 0.9,
      stream: false,
    });
    return (result.content ?? "").trim() || null;
  } catch (err) {
    logger.warn({ err }, "[social] LLM generation failed");
    return null;
  }
}

function buildCharacterDescription(data: CharacterData): string {
  const lines: string[] = [];
  lines.push(`Name: ${data.name}`);
  if (data.description) lines.push(`Description: ${trim(data.description, 600)}`);
  if (data.personality) lines.push(`Personality: ${trim(data.personality, 400)}`);
  const appearance = typeof data.extensions?.appearance === "string" ? data.extensions.appearance : "";
  if (appearance) lines.push(`Appearance: ${trim(appearance, 200)}`);
  return lines.join("\n");
}

export interface GeneratePostInput {
  db: DB;
  feedId: string;
  characterId: string;
  recentPosts: SocialPost[];
  /** Map of characterId -> display name, used to label recent posts. */
  characterNames: Map<string, string>;
  /** When true (and the bridge is enabled), inject the character's chat-event summary. */
  awarenessEnabled: boolean;
  topicHint?: string;
  feedConfig: SocialFeedConfig;
}

export async function generatePost(input: GeneratePostInput): Promise<string | null> {
  const charStorage = createCharactersStorage(input.db);
  const charRow = await charStorage.getById(input.characterId);
  if (!charRow) {
    logger.warn({ characterId: input.characterId }, "[social] Character not found for post generation");
    return null;
  }
  const data = parseCharacterData(charRow.data);
  if (!data) {
    logger.warn({ characterId: input.characterId }, "[social] Character data unparseable");
    return null;
  }

  const description = buildCharacterDescription(data);
  const timeline = formatRecentPosts(input.recentPosts, input.characterNames);
  const lifeEvents = input.awarenessEnabled
    ? await getRecentChatEventsForCharacter(input.db, input.characterId)
    : "";

  const systemPrompt = [
    `You are ${data.name}, posting on a Twitter-style social feed.`,
    `Write ONE short post in first person, in character, with personality.`,
    `Hard limit: 280 characters. No hashtags unless they would naturally appear.`,
    `Do not include quotation marks around the post. Do not introduce yourself.`,
    input.topicHint ? `Topic hint: ${trim(input.topicHint, 200)}` : "",
    input.feedConfig.topicHint && input.feedConfig.topicHint !== input.topicHint
      ? `Feed-wide context: ${trim(input.feedConfig.topicHint, 200)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  const userPromptParts: string[] = [
    `<character>\n${description}\n</character>`,
    `<recent_timeline>\n${timeline}\n</recent_timeline>`,
  ];
  if (lifeEvents) {
    userPromptParts.push(
      `<recent_life_events note="From your private life. Reference only if it feels natural; do not quote verbatim.">\n${lifeEvents}\n</recent_life_events>`,
    );
  }
  userPromptParts.push("Write your next post now. Respond with the post text only.");
  const userPrompt = userPromptParts.join("\n\n");

  const text = await generateLLM(input.db, systemPrompt, userPrompt, POST_MAX_TOKENS);
  if (!text) return null;
  // Strip surrounding quotes the model sometimes adds anyway.
  return text.replace(/^["'`]+|["'`]+$/g, "").trim().slice(0, 600);
}

export interface GenerateReplyInput {
  db: DB;
  characterId: string;
  parentPost: SocialPost;
  parentAuthorName: string;
  characterNames: Map<string, string>;
  awarenessEnabled: boolean;
}

export async function generateReply(input: GenerateReplyInput): Promise<string | null> {
  const charStorage = createCharactersStorage(input.db);
  const charRow = await charStorage.getById(input.characterId);
  if (!charRow) return null;
  const data = parseCharacterData(charRow.data);
  if (!data) return null;

  const description = buildCharacterDescription(data);
  const lifeEvents = input.awarenessEnabled
    ? await getRecentChatEventsForCharacter(input.db, input.characterId)
    : "";

  const systemPrompt = [
    `You are ${data.name}, replying to another user on a Twitter-style feed.`,
    `Write ONE short reply in first person, in character. 1–2 sentences, under 240 characters.`,
    `Do not wrap your reply in quotes. Do not address yourself.`,
  ].join("\n");

  const userPromptParts: string[] = [
    `<character>\n${description}\n</character>`,
    `<parent_post author="@${input.parentAuthorName}">\n${trim(input.parentPost.content, 600)}\n</parent_post>`,
  ];
  if (lifeEvents) {
    userPromptParts.push(
      `<recent_life_events note="From your private life. Reference only if it feels natural; do not quote verbatim.">\n${lifeEvents}\n</recent_life_events>`,
    );
  }
  userPromptParts.push("Write your reply now. Respond with the reply text only.");

  const text = await generateLLM(input.db, systemPrompt, userPromptParts.join("\n\n"), REPLY_MAX_TOKENS);
  if (!text) return null;
  return text.replace(/^["'`]+|["'`]+$/g, "").trim().slice(0, 500);
}
