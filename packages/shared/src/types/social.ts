// ──────────────────────────────────────────────
// Social Simulation Types
// ──────────────────────────────────────────────

/** Per-feed scheduler/probability configuration. */
export interface SocialFeedConfig {
  /** Interval between autonomous ticks, in milliseconds. */
  tickMs: number;
  /** Relative weight for "post a new status" actions. */
  postRate: number;
  /** Relative weight for "reply to an existing post" actions. */
  replyRate: number;
  /** Relative weight for "like a post" actions. */
  likeRate: number;
  /** Probability (0..1) that a generated post includes a generated image. */
  imageProb: number;
  /** Optional steering hint surfaced to the LLM when generating posts. */
  topicHint?: string;
}

export interface SocialFeed {
  id: string;
  name: string;
  description: string;
  config: SocialFeedConfig;
  isRunning: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SocialFeedMember {
  id: string;
  feedId: string;
  characterId: string;
  /** Bidirectional bridge toggle: social posts ↔ other chats. */
  awarenessEnabled: boolean;
  createdAt: string;
}

export interface SocialPost {
  id: string;
  feedId: string;
  /** Null when the user authored this post. */
  authorCharacterId: string | null;
  content: string;
  /** Relative gallery path (`feedId/filename.ext`), or null. */
  imagePath: string | null;
  likeCount: number;
  createdAt: string;
  /** Whether the current user has liked this post (filled in by API responses). */
  likedByUser?: boolean;
  /** Comments are inlined into list responses to keep the timeline render simple. */
  comments?: SocialComment[];
}

export interface SocialComment {
  id: string;
  postId: string;
  authorCharacterId: string | null;
  content: string;
  createdAt: string;
}

export interface SocialLike {
  id: string;
  postId: string;
  /** Character ID or the literal `"__user__"`. */
  actor: string;
  createdAt: string;
}

export const SOCIAL_USER_ACTOR = "__user__" as const;

export const DEFAULT_SOCIAL_FEED_CONFIG: SocialFeedConfig = {
  tickMs: 45_000,
  postRate: 3,
  replyRate: 2,
  likeRate: 5,
  imageProb: 0.2,
};
