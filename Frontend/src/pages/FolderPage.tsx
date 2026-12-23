import { formatDate } from "@/lib/formatDate";
import { useEffect, useMemo, useState, useCallback } from "react";
import {
  folderItems as getFolderItems,
  markItemRead,
  markUserFolderItemsRead,
  saveItem,
} from "../services/user.service";
import { Bookmark } from "lucide-react";
import { useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { getCategoryPresentation } from "../lib/categoryColors";
import { getEmptyItemsMessage } from "../lib/emptyStateMessages";

import AppHeader from "@/components/layout/AppHeader";
import { useBlocklist } from "@/context/blocklistContext";
import { getAuthUserId } from "@/auth";

import { usePolling } from "@/hooks/usePolling";
import { useCategorizationPolling } from "@/hooks/useCategorizationPolling";

interface FolderItems {
  item_id: number;
  title: string;
  link: string;
  description: string;
  pub_date: string;
  source_name: string;
  source_id: number;
  is_save: boolean;
  categories?: { name: string; color: string }[];
  feed_type: "rss" | "podcast";
  is_categorized?: boolean;
}

export default function FolderPage() {
  const [folderItems, setFolderItems] = useState<FolderItems[]>([]);
  const [loading, setLoading] = useState(true);
  const { folderId } = useParams<{ folderId: string }>();
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [selectedTime, setSelectedTime] = useState<
    "all" | "today" | "week" | "month"
  >(() => {
    const stored = sessionStorage.getItem("activeTimeFilter");
    if (
      stored === "today" ||
      stored === "week" ||
      stored === "month" ||
      stored === "all"
    ) {
      return stored;
    }
    return "all";
  });
  const [feedType, setFeedType] = useState<"rss" | "podcast">("rss");
  const [allCategories, setAllCategories] = useState<string[]>([]);

  const userId = getAuthUserId();
  if (!userId) {
    return null;
  }

  const { blocklist } = useBlocklist();

  const fetchFolderItems = useCallback(
    async (showLoading = true) => {
      if (showLoading) {
        setLoading(true);
      }
      try {
        const data = await getFolderItems(
          userId,
          Number(folderId),
          selectedTime,
        );
        const normalized = data.map((i: any) => ({
          ...i,
          is_save: Boolean(i.is_save),
        }));

        setFolderItems(normalized);

        const allCats: string[] = normalized.flatMap(
          (i: FolderItems) => i.categories?.map((cat) => cat.name) ?? [],
        );

        const unique = Array.from(new Set(allCats));
        setAllCategories(unique);
        return normalized;
      } catch (err) {
        console.error("Failed to load folder items:", err);
      } finally {
        setLoading(false);
      }
    },
    [userId, folderId, selectedTime],
  );

  const hasPendingCategories = useMemo(
    () => folderItems.some((item) => item.is_categorized === false),
    [folderItems],
  );

  usePolling(
    () => {
      fetchFolderItems(false);
    },
    !!userId && !!folderId,
    300000,
  );

  useCategorizationPolling(fetchFolderItems, hasPendingCategories);

  useEffect(() => {
    fetchFolderItems();
  }, [fetchFolderItems]);

  useEffect(() => {
    setSelectedCategory("All");
  }, [feedType]);

  const filterWithBlocklist = (items: FolderItems[], blocklist: string[]) => {
    return items.filter((item) => {
      const title = (item.title || "").toLowerCase();
      const desc = (item.description || "").toLowerCase();
      return !blocklist.some(
        (word) => title.includes(word) || desc.includes(word),
      );
    });
  };

  const handleMarkAsRead = async (itemId: number) => {
    try {
      await markItemRead(userId, itemId);
      setFolderItems((prev) => prev.filter((item) => item.item_id !== itemId));
    } catch (err) {
      console.error("Failed to mark as read:", err);
    }
  };

  const handleMarkAsReadFolder = async () => {
    if (!folderId) return;
    try {
      await markUserFolderItemsRead(userId, Number(folderId));
      await fetchFolderItems();
    } catch (err) {
      console.error("Failed to mark folder items as read:", err);
    }
  };

  const handleCategorySelect = (category: string) => {
    setSelectedCategory(category);
  };

  const handleSave = async (itemId: number) => {
    const item = folderItems.find((i) => i.item_id === itemId);
    if (!item) return;

    const intended = !item.is_save;
    setFolderItems((prev) =>
      prev.map((i) => (i.item_id === itemId ? { ...i, is_save: intended } : i)),
    );

    try {
      await saveItem(userId, itemId, intended);
      await fetchFolderItems();
    } catch (err) {
      console.error("Failed to toggle save:", err);
      setFolderItems((prev) =>
        prev.map((i) =>
          i.item_id === itemId ? { ...i, is_save: !intended } : i,
        ),
      );
    }
  };

  const filteredFolderItems = filterWithBlocklist(folderItems, blocklist)
    .filter((item) => item.feed_type === feedType)
    .filter(
      (item) =>
        selectedCategory === "All" ||
        item.categories?.some((c) => c.name === selectedCategory),
    )
    .sort(
      (a, b) => new Date(b.pub_date).getTime() - new Date(a.pub_date).getTime(),
    );

  return (
    <section className="flex min-h-screen w-full">
      <div className="flex-1 w-full">
        <AppHeader
          feedType={feedType}
          setFeedType={setFeedType}
          selectedCategory={selectedCategory}
          onCategorySelect={handleCategorySelect}
          categories={allCategories}
          selectedTime={selectedTime}
          setSelectedTime={setSelectedTime}
          onMarkAllRead={handleMarkAsReadFolder}
          filtersDisabled={loading || !folderItems.some((item) => item.feed_type === feedType)}
          timeFilterDisabled={loading}
          markAllReadDisabled={loading || filteredFolderItems.length === 0}
        />

        <div className="px-6">
          <section className="max-w-[1100px] mx-auto">
            {loading ? (
              <p className="text-[var(--text-light)]">Loading...</p>
            ) : folderItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-[80vh] w-full text-center">
                <img
                  src="/folderImage.png"
                  alt="No content in this folder"
                  className="w-56 mb-6 opacity-90"
                />
                <p className="text-lg font-semibold text-[var(--text)]">
                  {getEmptyItemsMessage(feedType)}
                </p>
                <p className="mt-2 text-sm text-[var(--text-light)] max-w-sm">
                  Add sources to this folder or adjust the selected filters to
                  see items here.
                </p>
              </div>
            ) : filteredFolderItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-[80vh] w-full">
                <img
                  src="/feedImage.png"
                  alt="Empty Feed"
                  className="w-85 h-auto mb-6"
                />
                <p className="text-[var(--text)] text-center">
                  {getEmptyItemsMessage(feedType)}
                </p>
              </div>
            ) : (
              <div className="flex flex-col divide-y divide-gray-300">
                {filteredFolderItems.map((item) => (
                  <div
                    key={item.item_id}
                    className="py-6 flex justify-between items-center hover:bg-[var(--hover)] transition"
                  >
                    <div className="flex-1 pr-4">
                      {item.categories && item.categories.length > 0 && (
                        <div className="flex flex-wrap gap-2 mb-2">
                          {item.categories.map((cat) => {
                            const { className, style } =
                              getCategoryPresentation(cat.name);

                            return (
                              <span
                                key={cat.name}
                                className={`text-[12px] px-2 py-0.5 rounded-full ${className}`}
                                style={style}
                              >
                                {cat.name}
                              </span>
                            );
                          })}
                        </div>
                      )}

                      <a
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleMarkAsRead(item.item_id)}
                        className="text-[var(--accent)] hover:underline font-semibold"
                      >
                        {item.title}
                      </a>

                      {item.description && (
                        <p className="text-[var(--text)] text-sm mt-1 line-clamp-3">
                          {item.description}
                        </p>
                      )}

                      {item.pub_date && (
                        <p className="text-xs text-gray-500 mt-4">
                          {item.source_name} •{" "}
                          {formatDate(item.pub_date)}
                        </p>
                      )}
                    </div>

                    <Button
                      variant="ghost"
                      className="ml-4 shrink-0 h-14 w-14 p-0"
                      onClick={() => handleSave(item.item_id)}
                    >
                      <Bookmark
                        size={20}
                        className={
                          item.is_save
                            ? "text-[var(--accent)] fill-[var(--accent)]"
                            : "text-gray-400"
                        }
                      />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
