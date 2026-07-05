// ──────────────────────────────────────────────
// Social Feed — Top-Level Overlay View
// ──────────────────────────────────────────────
import { useEffect, useMemo, useState } from "react";
import { Plus, Play, Pause, RefreshCw, Settings, Loader2, X } from "lucide-react";
import { cn } from "../../lib/utils";
import { useUIStore } from "../../stores/ui.store";
import {
  useSocialFeed,
  useSocialFeedPosts,
  useSocialFeeds,
  useSocialMembers,
  useStartFeed,
  useStopFeed,
  useTickFeed,
} from "../../hooks/use-social";
import { useCharacters } from "../../hooks/use-characters";
import { SocialPostCard } from "./SocialPostCard";
import { SocialComposer } from "./SocialComposer";
import { SocialFeedSetup } from "./SocialFeedSetup";

type CharacterRow = { id: string; data: string; avatarPath: string | null };

function parseName(raw: string): string {
  try {
    return (JSON.parse(raw) as { name?: string }).name?.trim() || "Unnamed";
  } catch {
    return "Unnamed";
  }
}

export function SocialFeedView() {
  const activeId = useUIStore((s) => s.activeSocialFeedId);
  const setActive = useUIStore((s) => s.setActiveSocialFeed);
  const closeView = useUIStore((s) => s.closeSocialFeed);

  const [setupOpen, setSetupOpen] = useState(false);
  const [editingFeedId, setEditingFeedId] = useState<string | null>(null);

  const feedsQuery = useSocialFeeds();
  const feeds = useMemo(() => feedsQuery.data ?? [], [feedsQuery.data]);

  // Auto-select first feed when nothing selected.
  useEffect(() => {
    if (activeId) return;
    if (feeds.length > 0) setActive(feeds[0]!.id);
  }, [activeId, feeds, setActive]);

  const feedQuery = useSocialFeed(activeId);
  const feed = feedQuery.data ?? null;
  const isRunning = !!feed?.isRunning;

  const postsQuery = useSocialFeedPosts(activeId, { liveRefresh: isRunning });
  const membersQuery = useSocialMembers(activeId);
  const charactersQuery = useCharacters(!!activeId);

  const startFeed = useStartFeed();
  const stopFeed = useStopFeed();
  const tickFeed = useTickFeed();

  const charactersById = useMemo(() => {
    const rows = (charactersQuery.data ?? []) as CharacterRow[];
    return new Map(rows.map((row) => [row.id, row]));
  }, [charactersQuery.data]);

  const membersById = useMemo(() => {
    const map = new Map<string, { id: string; name: string; avatarPath: string | null }>();
    for (const member of membersQuery.data ?? []) {
      const character = charactersById.get(member.characterId);
      map.set(member.characterId, {
        id: member.characterId,
        name: character ? parseName(character.data) : "Character",
        avatarPath: character?.avatarPath ?? null,
      });
    }
    return map;
  }, [membersQuery.data, charactersById]);

  const memberList = Array.from(membersById.values());
  const editingFeed = editingFeedId ? feeds.find((f) => f.id === editingFeedId) ?? null : null;

  return (
    <div
      data-component="SocialFeedView"
      className="flex h-full w-full flex-col bg-[var(--background)]"
    >
      <header className="flex flex-shrink-0 items-center justify-between gap-3 border-b border-[var(--border)]/40 px-4 py-3">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-semibold text-[var(--foreground)]">Social Feed</h1>
          <span className="rounded-full bg-[var(--muted)]/40 px-2 py-0.5 text-[10px] uppercase tracking-wide text-[var(--muted-foreground)]">
            simulation
          </span>
        </div>
        <button
          type="button"
          onClick={closeView}
          aria-label="Close social feed"
          className="rounded-full p-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)]/40 hover:text-[var(--foreground)]"
        >
          <X size={18} />
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Left rail: feed picker */}
        <aside className="hidden w-56 flex-shrink-0 flex-col border-r border-[var(--border)]/40 md:flex">
          <div className="flex items-center justify-between gap-2 p-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
              Feeds
            </span>
            <button
              type="button"
              onClick={() => {
                setEditingFeedId(null);
                setSetupOpen(true);
              }}
              aria-label="New feed"
              className="inline-flex items-center gap-1 rounded-full bg-[var(--primary)] px-2 py-0.5 text-[10px] font-semibold text-[var(--primary-foreground)]"
            >
              <Plus size={10} />
              New
            </button>
          </div>
          <ul className="flex-1 space-y-1 overflow-y-auto px-2 pb-2">
            {feedsQuery.isLoading ? (
              <li className="text-xs text-[var(--muted-foreground)]">Loading…</li>
            ) : feeds.length === 0 ? (
              <li className="rounded-md p-2 text-xs text-[var(--muted-foreground)]">
                No feeds yet. Click <span className="font-semibold">New</span> to create one.
              </li>
            ) : null}
            {feeds.map((f) => {
              const active = f.id === activeId;
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    onClick={() => setActive(f.id)}
                    className={cn(
                      "flex w-full flex-col items-start gap-0.5 rounded-md p-2 text-left text-sm transition-colors",
                      active ? "bg-[var(--primary)]/15 text-[var(--foreground)]" : "hover:bg-[var(--muted)]/40",
                    )}
                  >
                    <span className="flex w-full items-center gap-1 truncate font-medium">
                      <span className="truncate">{f.name}</span>
                      {f.isRunning ? (
                        <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-emerald-500" aria-label="Live" />
                      ) : null}
                    </span>
                    {f.description ? (
                      <span className="line-clamp-1 text-[11px] text-[var(--muted-foreground)]">
                        {f.description}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Center: timeline */}
        <main className="min-w-0 flex-1 overflow-y-auto">
          {!activeId ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-[var(--muted-foreground)]">
              <p>Pick a feed from the left rail or create one to start the simulation.</p>
              <button
                type="button"
                onClick={() => {
                  setEditingFeedId(null);
                  setSetupOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[var(--primary)] px-3 py-1.5 text-sm font-semibold text-[var(--primary-foreground)]"
              >
                <Plus size={14} />
                New feed
              </button>
            </div>
          ) : (
            <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4">
              {feed ? <SocialComposer feedId={feed.id} members={memberList} /> : null}
              {postsQuery.isLoading ? (
                <div className="flex items-center justify-center p-6 text-sm text-[var(--muted-foreground)]">
                  <Loader2 size={16} className="mr-2 animate-spin" />
                  Loading timeline…
                </div>
              ) : (postsQuery.data?.posts ?? []).length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border)]/40 p-6 text-center text-sm text-[var(--muted-foreground)]">
                  Nothing here yet. Post something, generate a post for a character, or click Start to let the
                  simulation run.
                </p>
              ) : (
                <div className="space-y-3">
                  {(postsQuery.data?.posts ?? []).map((post) => (
                    <SocialPostCard
                      key={post.id}
                      post={post}
                      feedId={feed!.id}
                      membersById={membersById}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </main>

        {/* Right rail: feed controls */}
        {feed ? (
          <aside className="hidden w-64 flex-shrink-0 flex-col gap-3 border-l border-[var(--border)]/40 p-3 lg:flex">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-[var(--foreground)]">{feed.name}</h2>
              {feed.description ? (
                <p className="text-xs text-[var(--muted-foreground)]">{feed.description}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {isRunning ? (
                <button
                  type="button"
                  onClick={() => stopFeed.mutate(feed.id)}
                  disabled={stopFeed.isPending}
                  className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 px-2.5 py-1 text-xs text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
                >
                  {stopFeed.isPending ? <Loader2 size={12} className="animate-spin" /> : <Pause size={12} />}
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => startFeed.mutate(feed.id)}
                  disabled={startFeed.isPending}
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-500 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  {startFeed.isPending ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                  Start
                </button>
              )}
              <button
                type="button"
                onClick={() => tickFeed.mutate(feed.id)}
                disabled={tickFeed.isPending}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border)]/40 px-2.5 py-1 text-xs hover:bg-[var(--muted)]/40 disabled:opacity-50"
              >
                {tickFeed.isPending ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                Tick
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingFeedId(feed.id);
                  setSetupOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-full border border-[var(--border)]/40 px-2.5 py-1 text-xs hover:bg-[var(--muted)]/40"
              >
                <Settings size={12} />
                Settings
              </button>
            </div>
            <div className="space-y-1">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                Members ({memberList.length})
              </h3>
              {memberList.length === 0 ? (
                <p className="text-xs text-[var(--muted-foreground)]">No characters yet — click Settings to add some.</p>
              ) : (
                <ul className="space-y-1">
                  {memberList.map((m) => (
                    <li key={m.id} className="flex items-center gap-2 text-xs">
                      {m.avatarPath ? (
                        <img src={m.avatarPath} alt="" className="h-5 w-5 rounded-full object-cover" />
                      ) : (
                        <div className="h-5 w-5 rounded-full bg-[var(--muted)]" />
                      )}
                      <span className="truncate">{m.name}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="mt-auto text-[10px] leading-relaxed text-[var(--muted-foreground)]">
              Tick interval: {Math.round(feed.config.tickMs / 1000)}s · image probability:{" "}
              {(feed.config.imageProb * 100).toFixed(0)}%
            </p>
          </aside>
        ) : null}
      </div>

      <SocialFeedSetup
        open={setupOpen}
        feed={editingFeed}
        onClose={() => {
          setSetupOpen(false);
          setEditingFeedId(null);
        }}
        onCreated={(id) => setActive(id)}
      />
    </div>
  );
}
