// ──────────────────────────────────────────────
// Social Simulation Zod Schemas
// ──────────────────────────────────────────────
import { z } from "zod";

export const socialFeedConfigSchema = z.object({
  tickMs: z.number().int().min(5_000).max(24 * 60 * 60 * 1000).default(45_000),
  postRate: z.number().min(0).max(100).default(3),
  replyRate: z.number().min(0).max(100).default(2),
  likeRate: z.number().min(0).max(100).default(5),
  imageProb: z.number().min(0).max(1).default(0.2),
  topicHint: z.string().max(500).optional(),
});

export const socialFeedCreateSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(2000).default(""),
  config: socialFeedConfigSchema.partial().optional(),
  characterIds: z.array(z.string().min(1)).max(50).optional(),
});

export const socialFeedUpdateSchema = z
  .object({
    name: z.string().min(1).max(200).optional(),
    description: z.string().max(2000).optional(),
    config: socialFeedConfigSchema.partial().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: "Must update at least one field" });

export const socialMembersReplaceSchema = z.object({
  characterIds: z.array(z.string().min(1)).max(50),
});

export const socialMemberUpdateSchema = z.object({
  awarenessEnabled: z.boolean(),
});

export const socialPostCreateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("user"),
    text: z.string().min(1).max(2000),
    imageData: z.string().optional(),
  }),
  z.object({
    kind: z.literal("ai"),
    characterId: z.string().min(1),
    topicHint: z.string().max(500).optional(),
    withImage: z.boolean().optional(),
  }),
]);

export const socialCommentCreateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), text: z.string().min(1).max(2000) }),
  z.object({
    kind: z.literal("ai"),
    characterId: z.string().min(1),
  }),
]);

export const socialLikeToggleSchema = z.object({
  actor: z.string().min(1),
});

export type SocialFeedCreateInput = z.infer<typeof socialFeedCreateSchema>;
export type SocialFeedUpdateInput = z.infer<typeof socialFeedUpdateSchema>;
export type SocialMembersReplaceInput = z.infer<typeof socialMembersReplaceSchema>;
export type SocialMemberUpdateInput = z.infer<typeof socialMemberUpdateSchema>;
export type SocialPostCreateInput = z.infer<typeof socialPostCreateSchema>;
export type SocialCommentCreateInput = z.infer<typeof socialCommentCreateSchema>;
export type SocialLikeToggleInput = z.infer<typeof socialLikeToggleSchema>;
