import { useCallback, useEffect, useRef, useState } from "react";
import type { ResumeCursor } from "@/shared/messaging";
import { background } from "../messaging";

/** Canonical token first, then any aliases that may hold older progress. */
export function resumeLookupTokens(collectionId: string | undefined, aliases: readonly string[] = []): string[] {
  return [...new Set([collectionId, ...aliases].filter((token): token is string => !!token))];
}

/** Finds saved progress for this album, including a cursor stored under an alias. */
export async function readResumeCursor(tokens: readonly string[]): Promise<ResumeCursor | null> {
  for (const token of tokens) {
    const cursor = await background.getResumeCursor(token);
    if (cursor) return cursor;
  }
  return null;
}

/** Moves a cursor found under an alias onto the canonical album token. */
export async function migrateResumeCursor(cursor: ResumeCursor, collectionId: string): Promise<ResumeCursor> {
  if (cursor.collectionToken === collectionId) return cursor;
  const migrated = { ...cursor, collectionToken: collectionId };
  await background.setResumeCursor(migrated);
  await background.removeResumeCursor(cursor.collectionToken);
  return migrated;
}

/** Saved progress of an interrupted bulk download of `collectionId`, and helpers to update it. */
export function useResumeCursor(collectionId: string | undefined, aliases: readonly string[] = []) {
  const [resumeCursor, setResumeCursor] = useState<ResumeCursor | null>(null);
  const tokensKey = resumeLookupTokens(collectionId, aliases).join("\0");
  const writeGeneration = useRef(0);

  const refreshProgress = useCallback(async () => {
    if (!collectionId) {
      setResumeCursor(null);
      return null;
    }
    const generation = writeGeneration.current;
    const tokens = tokensKey.split("\0").filter(Boolean);
    const found = await readResumeCursor(tokens);
    if (generation !== writeGeneration.current) return found;
    const cursor = found ? await migrateResumeCursor(found, collectionId) : null;
    if (generation !== writeGeneration.current) return cursor;
    setResumeCursor(cursor);
    return cursor;
  }, [collectionId, tokensKey]);

  useEffect(() => {
    void refreshProgress();
  }, [refreshProgress]);

  /** Stores a cursor with the file index immediately before that cursor. */
  const saveProgress = useCallback(
    async (cursor: string, lastIndex: number) => {
      if (!collectionId) return;
      writeGeneration.current += 1;
      const checkpoint = {
        collectionToken: collectionId,
        lastCursor: cursor,
        lastIndex,
      };
      await background.setResumeCursor(checkpoint);
      setResumeCursor({ ...checkpoint, lastUpdateAt: Math.floor(Date.now() / 1000) });
    },
    [collectionId],
  );

  const clearProgress = useCallback(async () => {
    if (!collectionId) return;
    writeGeneration.current += 1;
    const tokens = resumeLookupTokens(collectionId, tokensKey.split("\0"));
    await Promise.all(tokens.map((token) => background.removeResumeCursor(token)));
    setResumeCursor(null);
  }, [collectionId, tokensKey]);

  return { resumeCursor, saveProgress, clearProgress, refreshProgress };
}
