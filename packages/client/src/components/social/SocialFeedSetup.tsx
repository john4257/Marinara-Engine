// ──────────────────────────────────────────────
// Social Feed — Create / Edit Modal
// ──────────────────────────────────────────────
import { useEffect, useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { Modal } from "../ui/Modal";
import {
  useCreateSocialFeed,
  useDeleteSocialFeed,
  useReplaceSocialMembers,
  useSocialMembers,
  useUpdateSocialFeed,
  useUpdateSocialMember,
} from "../../hooks/use-social";
import { useCharacters } from "../../hooks/use-characters";
import type { SocialFeed, SocialFeedConfig } from "@marinara-engine/shared";
import { DEFAULT_SOCIAL_FEED_CONFIG } from "@marinara-engine/shared";

interface SocialFeedSetupProps {
  open: boolean;
  onClose: () => void;
  feed?: SocialFeed | null;
  onCreated?: (feedId: string) => void;
}

type CharacterRow = { id: string; data: string; avatarPath: string | null };

function parseName(raw: string): string {
  try {
    return (JSON.parse(raw) as { name?: string }).name?.trim() || "Unnamed";
  } catch {
    return "Unnamed";
  }
}

export function SocialFeedSetup({ open, onClose, feed, onCreated }: SocialFeedSetupProps) {
  const isEdit = !!feed;
  const [name, setName] = useState(feed?.name ?? "");
  const [description, setDescription] = useState(feed?.description ?? "");
  const [config, setConfig] = useState<SocialFeedConfig>(feed?.config ?? DEFAULT_SOCIAL_FEED_CONFIG);
  const [pickedCharacterIds, setPickedCharacterIds] = useState<string[]>([]);
  const [memberAwareness, setMemberAwareness] = useState<Record<string, boolean>>({});

  const charactersQuery = useCharacters(open);
  const membersQuery = useSocialMembers(open && feed ? feed.id : null);

  const createFeed = useCreateSocialFeed();
  const updateFeed = useUpdateSocialFeed();
  const replaceMembers = useReplaceSocialMembers();
  const updateMember = useUpdateSocialMember();
  const deleteFeed = useDeleteSocialFeed();

  // Sync local state when the modal opens / feed changes.
  useEffect(() => {
    if (!open) return;
    setName(feed?.name ?? "");
    setDescription(feed?.description ?? "");
    setConfig(feed?.config ?? DEFAULT_SOCIAL_FEED_CONFIG);
  }, [open, feed]);

  useEffect(() => {
    if (!membersQuery.data) {
      if (!feed) setPickedCharacterIds([]);
      return;
    }
    setPickedCharacterIds(membersQuery.data.map((m) => m.characterId));
    setMemberAwareness(Object.fromEntries(membersQuery.data.map((m) => [m.characterId, m.awarenessEnabled])));
  }, [membersQuery.data, feed]);

  const characters = (charactersQuery.data ?? []) as CharacterRow[];

  const toggleCharacter = (id: string) => {
    setPickedCharacterIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    setMemberAwareness((prev) => (prev[id] === undefined ? { ...prev, [id]: true } : prev));
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    if (isEdit && feed) {
      await updateFeed.mutateAsync({ id: feed.id, name, description, config });
      await replaceMembers.mutateAsync({ feedId: feed.id, characterIds: pickedCharacterIds });
      // Apply awareness diffs.
      for (const id of pickedCharacterIds) {
        const before = membersQuery.data?.find((m) => m.characterId === id)?.awarenessEnabled ?? true;
        const after = memberAwareness[id] ?? true;
        if (before !== after) {
          await updateMember.mutateAsync({ feedId: feed.id, characterId: id, awarenessEnabled: after });
        }
      }
      onClose();
      return;
    }
    const created = await createFeed.mutateAsync({
      name: name.trim(),
      description: description.trim(),
      config,
      characterIds: pickedCharacterIds,
    });
    onCreated?.(created.id);
    onClose();
  };

  const handleDelete = async () => {
    if (!feed) return;
    if (!window.confirm(`Delete feed "${feed.name}"? This removes all its posts, comments, and likes.`)) {
      return;
    }
    await deleteFeed.mutateAsync(feed.id);
    onClose();
  };

  const isSaving =
    createFeed.isPending || updateFeed.isPending || replaceMembers.isPending || updateMember.isPending;

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? "Edit Feed" : "New Feed"} width="max-w-2xl">
      <div className="space-y-4 p-4">
        <div className="space-y-1">
          <label className="text-xs font-semibold text-[var(--muted-foreground)]">Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Coffee Shop Crew"
            className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/50"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-semibold text-[var(--muted-foreground)]">Description</label>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
            placeholder="Optional context for the feed"
            className="w-full resize-none rounded-md border border-[var(--border)]/40 bg-transparent p-2 text-sm focus:outline-none focus:ring-1 focus:ring-[var(--primary)]/50"
          />
        </div>

        <fieldset className="space-y-2 rounded-lg border border-[var(--border)]/30 p-3">
          <legend className="px-1 text-xs font-semibold text-[var(--muted-foreground)]">Autonomous behavior</legend>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span>Tick interval (seconds)</span>
              <input
                type="number"
                min={5}
                step={5}
                value={Math.round(config.tickMs / 1000)}
                onChange={(e) =>
                  setConfig({ ...config, tickMs: Math.max(5_000, Number(e.target.value || 45) * 1_000) })
                }
                className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-1.5"
              />
            </label>
            <label className="space-y-1">
              <span>Image probability (0–1)</span>
              <input
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={config.imageProb}
                onChange={(e) =>
                  setConfig({ ...config, imageProb: Math.max(0, Math.min(1, Number(e.target.value || 0))) })
                }
                className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-1.5"
              />
            </label>
            <label className="space-y-1">
              <span>Post weight</span>
              <input
                type="number"
                min={0}
                value={config.postRate}
                onChange={(e) => setConfig({ ...config, postRate: Math.max(0, Number(e.target.value || 0)) })}
                className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-1.5"
              />
            </label>
            <label className="space-y-1">
              <span>Reply weight</span>
              <input
                type="number"
                min={0}
                value={config.replyRate}
                onChange={(e) => setConfig({ ...config, replyRate: Math.max(0, Number(e.target.value || 0)) })}
                className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-1.5"
              />
            </label>
            <label className="space-y-1">
              <span>Like weight</span>
              <input
                type="number"
                min={0}
                value={config.likeRate}
                onChange={(e) => setConfig({ ...config, likeRate: Math.max(0, Number(e.target.value || 0)) })}
                className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-1.5"
              />
            </label>
            <label className="space-y-1">
              <span>Topic hint (optional)</span>
              <input
                type="text"
                value={config.topicHint ?? ""}
                onChange={(e) => setConfig({ ...config, topicHint: e.target.value })}
                className="w-full rounded-md border border-[var(--border)]/40 bg-transparent p-1.5"
              />
            </label>
          </div>
        </fieldset>

        <fieldset className="space-y-2 rounded-lg border border-[var(--border)]/30 p-3">
          <legend className="px-1 text-xs font-semibold text-[var(--muted-foreground)]">Members</legend>
          {charactersQuery.isLoading ? (
            <p className="text-xs text-[var(--muted-foreground)]">Loading characters…</p>
          ) : characters.length === 0 ? (
            <p className="text-xs text-[var(--muted-foreground)]">
              Create a character first to add it to a feed.
            </p>
          ) : (
            <ul className="max-h-64 space-y-1 overflow-y-auto pr-1">
              {characters.map((c) => {
                const checked = pickedCharacterIds.includes(c.id);
                const name = parseName(c.data);
                return (
                  <li
                    key={c.id}
                    className="flex items-center gap-2 rounded-md p-1 hover:bg-[var(--muted)]/30"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleCharacter(c.id)}
                      className="h-4 w-4"
                    />
                    {c.avatarPath ? (
                      <img src={c.avatarPath} alt="" className="h-7 w-7 rounded-full object-cover" />
                    ) : (
                      <div className="h-7 w-7 rounded-full bg-[var(--muted)]" />
                    )}
                    <span className="flex-1 text-sm">{name}</span>
                    {checked ? (
                      <label className="flex items-center gap-1 text-[10px] text-[var(--muted-foreground)]">
                        <input
                          type="checkbox"
                          checked={memberAwareness[c.id] ?? true}
                          onChange={(e) =>
                            setMemberAwareness((prev) => ({ ...prev, [c.id]: e.target.checked }))
                          }
                          className="h-3 w-3"
                        />
                        Bridge to other chats
                      </label>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </fieldset>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)]/30 pt-3">
          {isEdit ? (
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleteFeed.isPending}
              className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 px-2 py-1 text-xs text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
            >
              {deleteFeed.isPending ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
              Delete feed
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[var(--border)]/40 px-3 py-1.5 text-sm hover:bg-[var(--muted)]/40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || !name.trim()}
              className="inline-flex items-center gap-1 rounded-md bg-[var(--primary)] px-3 py-1.5 text-sm font-semibold text-[var(--primary-foreground)] disabled:opacity-50"
            >
              {isSaving ? <Loader2 size={14} className="animate-spin" /> : null}
              {isEdit ? "Save" : "Create"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
