// ──────────────────────────────────────────────
// Social Feed — Single Post Card
// ──────────────────────────────────────────────
import { useState } from "react";
import { Heart, MessageCircle, Sparkles, Loader2 } from "lucide-react";
import type { SocialComment, SocialPost } from "@marinara-engine/shared";
import { cn } from "../../lib/utils";
import {
  useCreateUserComment,
  useGenerateAiReply,
  useToggleLike,
} from "../../hooks/use-social";

interface CharacterMeta {
  id: string;
  name: string;
  avatarPath: string | null;
}

interface SocialPostCardProps {
  post: SocialPost;
  feedId: string;
  membersById: Map<string, CharacterMeta>;
}

function buildImageUrl(imagePath: string): string {
  const [feedId, filename] = imagePath.split("/", 2);
  if (!feedId || !filename) return "";
  return `/api/gallery/file/${encodeURIComponent(feedId)}/${encodeURIComponent(filename)}`;
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 45) return `${diffSec}s`;
  if (diffSec < 60 * 60) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 60 * 60 * 24) return `${Math.floor(diffSec / 3600)}h`;
  return `${Math.floor(diffSec / 86400)}d`;
}

function AuthorChip({ meta }: { meta: { name: string; avatarPath: string | null; isUser?: boolean } }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-9 w-9 flex-shrink-0 overflow-hidden rounded-full bg-[var(--muted)]">
        {meta.avatarPath ? (
          <img src={meta.avatarPath} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs font-semibold text-[var(--muted-foreground)]">
            {meta.isUser ? "You" : meta.name.slice(0, 2).toUpperCase()}
          </div>
        )}
      </div>
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold text-[var(--foreground)]">
          {meta.name}
          {meta.isUser ? <span className="ml-1 text-[var(--muted-foreground)]">· you</span> : null}
        </div>
        <div className="truncate text-xs text-[var(--muted-foreground)]">@{meta.name.toLowerCase().replace(/\s+/g, "")}</div>
      </div>
    </div>
  );
}

function CommentRow({
  comment,
  membersById,
}: {
  comment: SocialComment;
  membersById: Map<string, CharacterMeta>;
}) {
  const meta = comment.authorCharacterId
    ? membersById.get(comment.authorCharacterId) ?? { id: comment.authorCharacterId, name: "Character", avatarPath: null }
    : { id: "__user__", name: "You", avatarPath: null };
  const isUser = !comment.authorCharacterId;
  return (
    <div className="flex gap-2 rounded-lg bg-[var(--muted)]/30 p-2">
      <div className="h-7 w-7 flex-shrink-0 overflow-hidden rounded-full bg-[var(--muted)]">
        {meta.avatarPath ? (
          <img src={meta.avatarPath} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[10px] font-semibold text-[var(--muted-foreground)]">
            {isUser ? "You" : meta.name.slice(0, 2).toUpperCase()}
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-[var(--foreground)]">{meta.name}</span>
          <span className="text-[10px] text-[var(--muted-foreground)]">{formatRelative(comment.createdAt)}</span>
        </div>
        <p className="whitespace-pre-wrap break-words text-sm text-[var(--foreground)]">{comment.content}</p>
      </div>
    </div>
  );
}

export function SocialPostCard({ post, feedId, membersById }: SocialPostCardProps) {
  const [commentDraft, setCommentDraft] = useState("");
  const [replyCharacterId, setReplyCharacterId] = useState<string>("");
  const [commentsOpen, setCommentsOpen] = useState(false);

  const toggleLike = useToggleLike();
  const createUserComment = useCreateUserComment();
  const generateAiReply = useGenerateAiReply();

  const authorMeta = post.authorCharacterId
    ? membersById.get(post.authorCharacterId) ?? {
        id: post.authorCharacterId,
        name: "Character",
        avatarPath: null,
      }
    : { id: "__user__", name: "You", avatarPath: null, isUser: true };

  const imageUrl = post.imagePath ? buildImageUrl(post.imagePath) : null;
  const comments = post.comments ?? [];
  const liked = !!post.likedByUser;

  const memberOptions = Array.from(membersById.values());
  const effectiveReplyCharacterId = replyCharacterId || memberOptions[0]?.id || "";

  return (
    <article
      data-component="SocialPostCard"
      className="space-y-3 rounded-xl border border-[var(--border)]/40 bg-[var(--background)]/60 p-4 shadow-sm"
    >
      <header className="flex items-center justify-between gap-3">
        <AuthorChip meta={authorMeta} />
        <span className="text-xs text-[var(--muted-foreground)]">{formatRelative(post.createdAt)}</span>
      </header>

      <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-[var(--foreground)]">
        {post.content}
      </p>

      {imageUrl ? (
        <div className="overflow-hidden rounded-lg border border-[var(--border)]/40">
          <img src={imageUrl} alt="Post attachment" className="block max-h-[60vh] w-full object-cover" />
        </div>
      ) : null}

      <footer className="flex flex-wrap items-center gap-4 border-t border-[var(--border)]/30 pt-3">
        <button
          type="button"
          onClick={() => toggleLike.mutate({ postId: post.id, feedId })}
          disabled={toggleLike.isPending}
          aria-pressed={liked}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-sm transition-colors",
            liked
              ? "bg-rose-500/15 text-rose-500"
              : "text-[var(--muted-foreground)] hover:bg-[var(--muted)]/40 hover:text-[var(--foreground)]",
          )}
        >
          <Heart size={16} fill={liked ? "currentColor" : "none"} />
          <span>{post.likeCount}</span>
        </button>
        <button
          type="button"
          onClick={() => setCommentsOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-sm text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)]/40 hover:text-[var(--foreground)]"
        >
          <MessageCircle size={16} />
          <span>{comments.length}</span>
        </button>
      </footer>

      {commentsOpen ? (
        <div className="space-y-2">
          {comments.length > 0 ? (
            <div className="space-y-2">
              {comments.map((comment) => (
                <CommentRow key={comment.id} comment={comment} membersById={membersById} />
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--muted-foreground)]">No replies yet.</p>
          )}

          <div className="flex flex-col gap-2 rounded-lg border border-[var(--border)]/40 bg-[var(--background)]/40 p-2">
            <textarea
              value={commentDraft}
              onChange={(e) => setCommentDraft(e.target.value)}
              placeholder="Write a reply…"
              rows={2}
              className="w-full resize-none rounded-md border border-[var(--border)]/40 bg-transparent p-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/50"
            />
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!commentDraft.trim() || createUserComment.isPending}
                onClick={async () => {
                  const text = commentDraft.trim();
                  if (!text) return;
                  await createUserComment.mutateAsync({ postId: post.id, text, feedId });
                  setCommentDraft("");
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--primary)] px-3 py-1 text-xs font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
              >
                {createUserComment.isPending ? <Loader2 size={12} className="animate-spin" /> : null}
                Reply
              </button>
              <div className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
                <span>or as</span>
                <select
                  value={effectiveReplyCharacterId}
                  onChange={(e) => setReplyCharacterId(e.target.value)}
                  className="rounded-md border border-[var(--border)]/40 bg-transparent px-1 py-0.5 text-xs"
                >
                  {memberOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!effectiveReplyCharacterId || generateAiReply.isPending}
                  onClick={() =>
                    generateAiReply.mutate({
                      postId: post.id,
                      characterId: effectiveReplyCharacterId,
                      feedId,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-full border border-[var(--border)]/40 px-2 py-0.5 text-xs hover:bg-[var(--muted)]/40 disabled:opacity-50"
                >
                  {generateAiReply.isPending ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                  Generate
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}
