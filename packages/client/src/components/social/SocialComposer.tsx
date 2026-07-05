// ──────────────────────────────────────────────
// Social Feed — Composer (user post or AI-as-character)
// ──────────────────────────────────────────────
import { useState } from "react";
import { Loader2, Sparkles, Send, Image as ImageIcon } from "lucide-react";
import { useCreateUserPost, useGenerateAiPost } from "../../hooks/use-social";

interface CharacterMeta {
  id: string;
  name: string;
}

interface SocialComposerProps {
  feedId: string;
  members: CharacterMeta[];
}

export function SocialComposer({ feedId, members }: SocialComposerProps) {
  const [text, setText] = useState("");
  const [withImage, setWithImage] = useState(false);
  const [topicHint, setTopicHint] = useState("");
  const [characterId, setCharacterId] = useState(members[0]?.id ?? "");

  const createUserPost = useCreateUserPost();
  const generateAiPost = useGenerateAiPost();

  const effectiveCharacterId = characterId || members[0]?.id || "";

  const handleUserPost = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    await createUserPost.mutateAsync({ feedId, text: trimmed });
    setText("");
  };

  const handleAiPost = async () => {
    if (!effectiveCharacterId) return;
    await generateAiPost.mutateAsync({
      feedId,
      characterId: effectiveCharacterId,
      withImage,
      topicHint: topicHint.trim() || undefined,
    });
    setTopicHint("");
  };

  return (
    <section
      data-component="SocialComposer"
      className="space-y-3 rounded-xl border border-[var(--border)]/40 bg-[var(--background)]/60 p-4"
    >
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="What's happening?"
        rows={3}
        className="w-full resize-none rounded-md border border-[var(--border)]/40 bg-transparent p-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/50"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleUserPost}
          disabled={!text.trim() || createUserPost.isPending}
          className="inline-flex items-center gap-1.5 rounded-full bg-[var(--primary)] px-3 py-1.5 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
        >
          {createUserPost.isPending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          Post
        </button>
        <span className="text-xs text-[var(--muted-foreground)]">or generate as</span>
        <select
          value={effectiveCharacterId}
          onChange={(e) => setCharacterId(e.target.value)}
          disabled={members.length === 0}
          className="rounded-md border border-[var(--border)]/40 bg-transparent px-2 py-1 text-xs"
        >
          {members.length === 0 ? <option value="">No members</option> : null}
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <label className="inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
          <input
            type="checkbox"
            checked={withImage}
            onChange={(e) => setWithImage(e.target.checked)}
            className="h-3 w-3"
          />
          <ImageIcon size={12} />
          image
        </label>
        <button
          type="button"
          disabled={!effectiveCharacterId || generateAiPost.isPending}
          onClick={handleAiPost}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)]/40 px-3 py-1.5 text-sm hover:bg-[var(--muted)]/40 disabled:opacity-50"
        >
          {generateAiPost.isPending ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          Generate
        </button>
      </div>
      <input
        type="text"
        value={topicHint}
        onChange={(e) => setTopicHint(e.target.value)}
        placeholder="Optional topic for the generated post (e.g. 'their morning coffee')"
        className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-2 text-xs text-[var(--muted-foreground)] focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/50"
      />
    </section>
  );
}
