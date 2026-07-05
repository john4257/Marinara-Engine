// ──────────────────────────────────────────────
// Social Simulation — Image Generator
// ──────────────────────────────────────────────
// Reuses the engine's existing `generateImage()` pipeline. Decides whether to
// generate an image for a post based on the feed's `imageProb`, builds a short
// visual prompt from the post text + character appearance, and saves the
// result under the gallery directory keyed by feedId.
// ──────────────────────────────────────────────
import { eq } from "drizzle-orm";
import type { CharacterData, SocialFeedConfig } from "@marinara-engine/shared";
import type { DB } from "../../db/connection.js";
import { apiConnections } from "../../db/schema/index.js";
import { decryptApiKey } from "../../utils/crypto.js";
import { logger } from "../../lib/logger.js";
import { generateImage, saveImageToDisk } from "../image/image-generation.js";
import { resolveConnectionImageDefaults } from "../image/image-generation-defaults.js";

const DEFAULT_WIDTH = 768;
const DEFAULT_HEIGHT = 768;

async function findImageGenConnection(db: DB) {
  const rows = await db.select().from(apiConnections).where(eq(apiConnections.provider, "image_generation"));
  if (rows.length === 0) return null;
  // Prefer the default if present.
  const preferred = rows.find((row) => row.isDefault === "true") ?? rows[0]!;
  return { ...preferred, apiKey: decryptApiKey(preferred.apiKeyEncrypted) };
}

function buildVisualPrompt(postText: string, character: CharacterData | null): string {
  const appearance =
    typeof character?.extensions?.appearance === "string" ? character.extensions.appearance : "";
  const subject = appearance.trim() || character?.description?.trim() || "";
  const summary = postText.replace(/\s+/g, " ").trim().slice(0, 180);
  return [
    summary,
    subject ? `Subject: ${subject.slice(0, 200)}.` : "",
    "Style: vibrant social-media-friendly illustration, clean composition.",
    "Avoid: text overlays, watermarks, logos, UI elements.",
  ]
    .filter(Boolean)
    .join(" ");
}

export interface MaybeGenerateImageInput {
  db: DB;
  feedId: string;
  feedConfig: SocialFeedConfig;
  postText: string;
  character: CharacterData | null;
  force?: boolean;
}

export async function maybeGenerateImage(input: MaybeGenerateImageInput): Promise<string | null> {
  const roll = input.force ? 1 : Math.random();
  if (!input.force && roll > input.feedConfig.imageProb) return null;

  const conn = await findImageGenConnection(input.db);
  if (!conn) {
    if (input.force) {
      logger.warn("[social] Image requested but no image_generation connection configured");
    }
    return null;
  }

  const prompt = buildVisualPrompt(input.postText, input.character);
  try {
    const imageDefaults = resolveConnectionImageDefaults(conn);
    const result = await generateImage(
      conn.model || "",
      conn.baseUrl || "",
      conn.apiKey,
      conn.imageService || conn.imageGenerationSource || "",
      {
        prompt,
        model: conn.model || undefined,
        width: DEFAULT_WIDTH,
        height: DEFAULT_HEIGHT,
        imageEndpointId: conn.imageEndpointId || undefined,
        comfyWorkflow: conn.comfyuiWorkflow || undefined,
        imageDefaults,
      },
    );
    return saveImageToDisk(input.feedId, result.base64, result.ext);
  } catch (err) {
    logger.warn({ err, feedId: input.feedId }, "[social] Image generation failed");
    return null;
  }
}
