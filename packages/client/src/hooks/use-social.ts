// ──────────────────────────────────────────────
// Hooks: Social Simulation
// ──────────────────────────────────────────────
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  SocialComment,
  SocialFeed,
  SocialFeedMember,
  SocialPost,
  SocialFeedCreateInput,
  SocialFeedUpdateInput,
  SocialMembersReplaceInput,
  SocialMemberUpdateInput,
} from "@marinara-engine/shared";
import { api } from "../lib/api-client";

export const socialKeys = {
  all: ["social"] as const,
  feeds: () => [...socialKeys.all, "feeds"] as const,
  feed: (id: string) => [...socialKeys.all, "feed", id] as const,
  members: (feedId: string) => [...socialKeys.all, "members", feedId] as const,
  posts: (feedId: string) => [...socialKeys.all, "posts", feedId] as const,
};

export interface SocialPostsPage {
  posts: SocialPost[];
  nextCursor: string | null;
}

export function useSocialFeeds() {
  return useQuery({
    queryKey: socialKeys.feeds(),
    queryFn: () => api.get<SocialFeed[]>("/social/feeds"),
    staleTime: 5_000,
  });
}

export function useSocialFeed(id: string | null) {
  return useQuery({
    enabled: !!id,
    queryKey: id ? socialKeys.feed(id) : ["social", "feed", "_none"],
    queryFn: () => api.get<SocialFeed>(`/social/feeds/${id}`),
  });
}

export function useSocialMembers(feedId: string | null) {
  return useQuery({
    enabled: !!feedId,
    queryKey: feedId ? socialKeys.members(feedId) : ["social", "members", "_none"],
    queryFn: () => api.get<SocialFeedMember[]>(`/social/feeds/${feedId}/members`),
  });
}

export function useSocialFeedPosts(feedId: string | null, opts: { liveRefresh?: boolean } = {}) {
  return useQuery({
    enabled: !!feedId,
    queryKey: feedId ? socialKeys.posts(feedId) : ["social", "posts", "_none"],
    queryFn: () => api.get<SocialPostsPage>(`/social/feeds/${feedId}/posts?limit=25`),
    refetchInterval: opts.liveRefresh ? 5_000 : false,
  });
}

export function useCreateSocialFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: SocialFeedCreateInput) => api.post<SocialFeed>("/social/feeds", data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.feeds() });
    },
  });
}

export function useUpdateSocialFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string } & SocialFeedUpdateInput) =>
      api.patch<SocialFeed>(`/social/feeds/${id}`, data),
    onSuccess: (feed) => {
      qc.invalidateQueries({ queryKey: socialKeys.feeds() });
      qc.invalidateQueries({ queryKey: socialKeys.feed(feed.id) });
    },
  });
}

export function useDeleteSocialFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/social/feeds/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: socialKeys.feeds() });
    },
  });
}

export function useReplaceSocialMembers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ feedId, ...data }: { feedId: string } & SocialMembersReplaceInput) =>
      api.put<SocialFeedMember[]>(`/social/feeds/${feedId}/members`, data),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: socialKeys.members(vars.feedId) });
    },
  });
}

export function useUpdateSocialMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      feedId,
      characterId,
      ...data
    }: { feedId: string; characterId: string } & SocialMemberUpdateInput) =>
      api.patch<SocialFeedMember>(`/social/feeds/${feedId}/members/${characterId}`, data),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: socialKeys.members(vars.feedId) });
    },
  });
}

export function useCreateUserPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ feedId, text, imageData }: { feedId: string; text: string; imageData?: string }) =>
      api.post<SocialPost>(`/social/feeds/${feedId}/posts`, { kind: "user", text, imageData }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: socialKeys.posts(vars.feedId) });
    },
  });
}

export function useGenerateAiPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      feedId,
      characterId,
      withImage,
      topicHint,
    }: {
      feedId: string;
      characterId: string;
      withImage?: boolean;
      topicHint?: string;
    }) =>
      api.post<SocialPost>(`/social/feeds/${feedId}/posts`, {
        kind: "ai",
        characterId,
        withImage,
        topicHint,
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: socialKeys.posts(vars.feedId) });
    },
  });
}

export function useCreateUserComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { postId: string; text: string; feedId: string }) =>
      api.post<SocialComment>(`/social/posts/${vars.postId}/comments`, { kind: "user", text: vars.text }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: socialKeys.posts(vars.feedId) });
    },
  });
}

export function useGenerateAiReply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { postId: string; characterId: string; feedId: string }) =>
      api.post<SocialComment>(`/social/posts/${vars.postId}/comments`, {
        kind: "ai",
        characterId: vars.characterId,
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: socialKeys.posts(vars.feedId) });
    },
  });
}

export function useToggleLike() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { postId: string; feedId: string }) =>
      api.post<{ liked: boolean; count: number }>(`/social/posts/${vars.postId}/like`, { actor: "user" }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: socialKeys.posts(vars.feedId) });
    },
  });
}

export function useStartFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (feedId: string) => api.post<SocialFeed>(`/social/feeds/${feedId}/start`),
    onSuccess: (feed) => {
      qc.invalidateQueries({ queryKey: socialKeys.feeds() });
      qc.invalidateQueries({ queryKey: socialKeys.feed(feed.id) });
    },
  });
}

export function useStopFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (feedId: string) => api.post<SocialFeed>(`/social/feeds/${feedId}/stop`),
    onSuccess: (feed) => {
      qc.invalidateQueries({ queryKey: socialKeys.feeds() });
      qc.invalidateQueries({ queryKey: socialKeys.feed(feed.id) });
    },
  });
}

export function useTickFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (feedId: string) => api.post<{ ok: boolean }>(`/social/feeds/${feedId}/tick`),
    onSuccess: (_data, feedId) => {
      qc.invalidateQueries({ queryKey: socialKeys.posts(feedId) });
    },
  });
}
