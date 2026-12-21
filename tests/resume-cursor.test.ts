import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResumeCursor } from "@/shared/messaging";
import { migrateResumeCursor, readResumeCursor, resumeLookupTokens } from "@/inject/app/state/resume-cursor";
import { resolveRouteAlbum } from "@/inject/app/fetchers/route-album";
import type { IgRouteContextValue } from "@/inject/app/ig/modules";

const store = vi.hoisted(() => new Map<string, ResumeCursor>());

vi.mock("@/inject/app/messaging", () => ({
  background: {
    getResumeCursor: async (collectionToken: string) => store.get(collectionToken) ?? null,
    setResumeCursor: async (cursor: Omit<ResumeCursor, "lastUpdateAt">) => {
      store.set(cursor.collectionToken, { ...cursor, lastUpdateAt: 1_700_000_000 });
    },
    removeResumeCursor: async (collectionToken: string) => {
      store.delete(collectionToken);
    },
  },
}));

const cursor = (collectionToken: string, lastCursor: string, lastIndex: number): ResumeCursor => ({
  collectionToken,
  lastCursor,
  lastIndex,
  lastUpdateAt: 1_700_000_000,
});

const route = (username: string, id?: string): IgRouteContextValue => ({
  rootView: { props: { id, page_logging: { name: "profilePage" } } },
  params: { username },
});

beforeEach(() => store.clear());

describe("resume cursor lookup", () => {
  it("offers the saved checkpoint after an error on the same profile", async () => {
    store.set("someone_posts", cursor("someone_posts", "rest:next", 12));
    const album = resolveRouteAlbum(route("someone", "999"), "/someone/");
    const found = await readResumeCursor(resumeLookupTokens(album.collectionId, album.collectionAliases));
    expect(found).toMatchObject({ collectionToken: "someone_posts", lastCursor: "rest:next", lastIndex: 12 });
  });

  it("keeps progress after a manual stop so the same album can resume", async () => {
    store.set("someone_posts", cursor("someone_posts", "rest:", 0));
    const found = await readResumeCursor(["someone_posts"]);
    expect(found?.lastCursor).toBe("rest:");
    expect(found?.lastIndex).toBe(0);
  });

  it("finds a profile checkpoint on a later visit, including an older id-based key", async () => {
    store.set("999_posts", cursor("999_posts", "graphql:abc", 24));
    const laterVisit = resolveRouteAlbum(null, "/someone/");
    expect(laterVisit.collectionId).toBe("someone_posts");

    const withId = resolveRouteAlbum(route("someone", "999"), "/someone/");
    const found = await readResumeCursor(resumeLookupTokens(withId.collectionId, withId.collectionAliases));
    expect(found).toMatchObject({ lastCursor: "graphql:abc", lastIndex: 24 });

    const migrated = await migrateResumeCursor(found!, withId.collectionId);
    expect(migrated.collectionToken).toBe("someone_posts");
    expect(store.has("999_posts")).toBe(false);
    expect(store.get("someone_posts")?.lastCursor).toBe("graphql:abc");
  });

  it("does not resume a different profile or tab from another album's cursor", async () => {
    store.set("someone_posts", cursor("someone_posts", "rest:next", 8));
    store.set("someone_reels", cursor("someone_reels", "rest:reels", 3));

    const otherProfile = resolveRouteAlbum(route("other", "111"), "/other/");
    const reels = resolveRouteAlbum(
      { ...route("someone", "999"), params: { username: "someone", tab: "reels" } },
      "/someone/reels/",
    );

    expect(
      await readResumeCursor(resumeLookupTokens(otherProfile.collectionId, otherProfile.collectionAliases)),
    ).toBeNull();
    expect(await readResumeCursor(resumeLookupTokens(reels.collectionId, reels.collectionAliases))).toMatchObject({
      lastCursor: "rest:reels",
      lastIndex: 3,
    });
  });

  it("returns nothing after a completed download clears every alias", async () => {
    store.set("someone_posts", cursor("someone_posts", "rest:next", 8));
    store.set("999_posts", cursor("999_posts", "rest:next", 8));
    for (const token of resumeLookupTokens("someone_posts", ["999_posts"])) store.delete(token);
    expect(await readResumeCursor(["someone_posts", "999_posts"])).toBeNull();
  });
});
