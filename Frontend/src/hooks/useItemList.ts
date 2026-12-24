import { useCallback, useEffect, useRef, useState } from "react";
import { usePolling } from "./usePolling";
import { useCategorizationPolling } from "./useCategorizationPolling";
import { markItemRead, saveItem } from "@/services/user.service";

const REFRESH_INTERVAL_MS = 300000;

interface ListItem {
  item_id: number;
  is_save: boolean;
  is_categorized?: boolean;
}

interface BookmarkChange {
  /** What the visitor last chose, and so what the icon shows. */
  wanted: boolean;
  /** What the server is known to have. */
  saved: boolean;
  saving: boolean;
  clickedWhileSaving: boolean;
  /** Number of the last request made before saving finished. Its reply may predate the save. */
  lastRequestBeforeSaved: number;
}

export interface ItemListReply<T> {
  items: T[];
  /** Updates page state that comes from the same reply. Skipped if the reply is out of date. */
  onShown?: () => void;
}

/**
 * The item list behind the feed, source and folder pages. It reloads whenever `load`
 * changes, so `load` must be memoized on what the visitor is looking at.
 */
export function useItemList<T extends ListItem>(
  userId: number,
  load: () => Promise<ItemListReply<T>>,
) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);

  // Only the reply to the most recent request may be shown.
  const latestRequest = useRef(0);
  const running = useRef(new Set<Promise<void>>());
  /** Requests the view on screen now. Null once the page is gone. */
  const currentRequest = useRef<(() => Promise<void>) | null>(null);
  const shownLoad = useRef<typeof load | null>(null);

  const bookmarkChanges = useRef(new Map<number, BookmarkChange>());
  /** Item id to the number of the last request made before the item was marked as read. */
  const lastRequestBeforeRead = useRef(new Map<number, number>());

  /** Applies the visitor's own changes that a reply may have been too early to include. */
  const withLocalChanges = useCallback((replyItems: T[], requestId: number) => {
    for (const [itemId, change] of bookmarkChanges.current) {
      if (!change.saving && change.lastRequestBeforeSaved < requestId) {
        bookmarkChanges.current.delete(itemId);
      }
    }
    for (const [itemId, lastRequest] of lastRequestBeforeRead.current) {
      if (lastRequest < requestId) lastRequestBeforeRead.current.delete(itemId);
    }
    return replyItems
      .filter((item) => !lastRequestBeforeRead.current.has(item.item_id))
      .map((item) => ({
        ...item,
        is_save:
          bookmarkChanges.current.get(item.item_id)?.wanted ??
          Boolean(item.is_save),
      }));
  }, []);

  const request = useCallback((): Promise<void> => {
    const requestId = ++latestRequest.current;

    const run = async () => {
      try {
        const reply = await load();
        if (requestId !== latestRequest.current) return;
        shownLoad.current = load;
        setItems(withLocalChanges(reply.items, requestId));
        reply.onShown?.();
      } catch (err) {
        console.error("Failed to load items:", err);
        if (requestId !== latestRequest.current) return;
        // Don't leave another source's or folder's items on screen.
        if (shownLoad.current !== load) setItems([]);
      }
      setLoading(false);
    };

    const promise = run().finally(() => running.current.delete(promise));
    running.current.add(promise);
    return promise;
  }, [load, withLocalChanges]);

  const stopShowingReplies = useCallback(() => {
    latestRequest.current++;
    currentRequest.current = null;
  }, []);

  /** Loads the list now, replacing any request still on its way. */
  const reload = useCallback(async () => {
    if (currentRequest.current === request) {
      setLoading(true);
      await request();
      return;
    }
    // The visitor has moved on since this was called for. Leave the current view's request
    // alone, then refresh that view, as its reply may predate the change behind this reload.
    while (running.current.size > 0) await Promise.all(running.current);
    await currentRequest.current?.();
  }, [request]);

  /** Background refresh: if a request is already running, waits for it instead of adding one. */
  const refresh = useCallback(async () => {
    if (running.current.size > 0) {
      await Promise.all(running.current);
      return;
    }
    await request();
  }, [request]);

  useEffect(() => {
    currentRequest.current = request;
    void reload();
    return stopShowingReplies;
  }, [request, reload, stopShowingReplies]);

  usePolling(refresh, true, REFRESH_INTERVAL_MS);

  // Poll while background categorization runs so pills appear without manual refresh.
  useCategorizationPolling(
    refresh,
    items.some((item) => item.is_categorized === false),
  );

  const showBookmark = (itemId: number, isSaved: boolean) =>
    setItems((prev) =>
      prev.map((i) => (i.item_id === itemId ? { ...i, is_save: isSaved } : i)),
    );

  /** Shows the new state at once, then saves it. Saves of one item never overlap. */
  const toggleSave = async (itemId: number) => {
    const current = bookmarkChanges.current.get(itemId);
    if (current?.saving) {
      current.wanted = !current.wanted;
      current.clickedWhileSaving = true;
      showBookmark(itemId, current.wanted);
      return;
    }

    const item = items.find((i) => i.item_id === itemId);
    if (!item) return;
    const change: BookmarkChange = {
      wanted: !item.is_save,
      saved: item.is_save,
      saving: true,
      clickedWhileSaving: false,
      lastRequestBeforeSaved: 0,
    };
    bookmarkChanges.current.set(itemId, change);
    showBookmark(itemId, change.wanted);

    while (change.wanted !== change.saved) {
      const sent = change.wanted;
      change.clickedWhileSaving = false;
      try {
        await saveItem(userId, itemId, sent);
        change.saved = sent;
      } catch (err) {
        console.error("Failed to toggle save:", err);
        // A newer click still gets its own try.
        if (!change.clickedWhileSaving) change.wanted = change.saved;
      }
    }

    change.saving = false;
    change.lastRequestBeforeSaved = latestRequest.current;
    showBookmark(itemId, change.saved);
  };

  const markRead = async (itemId: number) => {
    try {
      await markItemRead(userId, itemId);
      lastRequestBeforeRead.current.set(itemId, latestRequest.current);
      setItems((prev) => prev.filter((i) => i.item_id !== itemId));
    } catch (err) {
      console.error("Failed to mark as read:", err);
    }
  };

  return { items, loading, reload, toggleSave, markRead };
}
