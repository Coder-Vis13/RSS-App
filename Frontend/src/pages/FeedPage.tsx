//container - all logic, owns its own data

import { formatDate } from "@/lib/formatDate";
import { useState, useEffect, useMemo, useCallback } from "react";
import { Bookmark } from "lucide-react";
import { Button } from "../components/ui/button";

import { useItemList } from "@/hooks/useItemList";

import {
  userFeedItems,
  markUserFeedItemsRead,
  getItemsByCategory,
} from "../services/user.service";

import AppHeader from "@/components/layout/AppHeader";
import { useBlocklist } from "@/context/blocklistContext";

import { getCategoryPresentation } from "../lib/categoryColors";
import { getEmptyItemsMessage } from "../lib/emptyStateMessages";
import { getAuthUserId } from "@/auth";

interface FeedItems {
  item_id: number;
  title: string;
  link: string;
  description: string;
  pub_date: string;
  source_name: string;
  is_save: boolean;
  feed_type: "rss" | "podcast";
  source_id?: number;
  categories?: { name: string; color: string }[];
  is_categorized?: boolean;
}

export default function FeedPage() {
  const [hasItemsForFeedType, setHasItemsForFeedType] = useState(false);
  // const [sources, setSources] = useState<UserSources[]>([]);
  const [feedType, setFeedType] = useState<"rss" | "podcast">("rss");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [allCategories, setAllCategories] = useState<string[]>([]);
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

  /** The feed type and time range that `allCategories` and `hasItemsForFeedType` describe. */
  const [categoriesView, setCategoriesView] = useState<string | null>(null);
  const currentView = `${feedType}:${selectedTime}`;

  const userId = getAuthUserId();
  if (!userId) {
    return null;
  }

  const { blocklist } = useBlocklist();

  const loadFeed = useCallback(async () => {
    const allItems: FeedItems[] = await userFeedItems(userId, selectedTime);
    const items: FeedItems[] =
      selectedCategory === "All"
        ? allItems
        : await getItemsByCategory(userId, selectedCategory, selectedTime);

    return {
      items,
      onShown: () => {
        setCategoriesView(`${feedType}:${selectedTime}`);
        const itemsOfType = allItems.filter((i) => i.feed_type === feedType);
        setHasItemsForFeedType(itemsOfType.length > 0);
        setAllCategories(
          Array.from(
            new Set(
              itemsOfType.flatMap((i) =>
                (i.categories || []).map((c) => c?.name || "Uncategorized"),
              ),
            ),
          ),
        );
      },
    };
  }, [userId, selectedCategory, selectedTime, feedType]);

  const {
    items: feedItems,
    loading,
    reload,
    toggleSave,
    markRead,
  } = useItemList(userId, loadFeed);

  useEffect(() => {
    setSelectedCategory("All");
  }, [feedType]);

  const handleMarkAsReadFeed = async () => {
    try {
      if (feedItems.length === 0) await markUserFeedItemsRead(userId);
      await reload();
    } catch (err) {
      console.error("Failed to mark all as read:", err);
    }
  };

  const handleCategorySelect = (category: string) => {
    setSelectedCategory(category);
  };

  const filterWithBlocklist = (items: FeedItems[], blocklist: string[]) => {
    return items.filter((article) => {
      const title = (article.title || "").toLowerCase();
      const desc = (article.description || "").toLowerCase();
      return !blocklist.some(
        (word) => title.includes(word) || desc.includes(word),
      );
    });
  };

  const filteredFeedItems = useMemo(() => {
    return filterWithBlocklist(
      feedItems.filter((i) => i.feed_type === feedType),
      blocklist,
    ).sort((a, b) => b.pub_date.localeCompare(a.pub_date));
  }, [feedItems, feedType, blocklist]);

  return (
    <div className="flex min-h-screen w-full">
      <main className="flex-1 w-full">
        <AppHeader
          feedType={feedType}
          setFeedType={setFeedType}
          selectedCategory={selectedCategory}
          onCategorySelect={handleCategorySelect}
          categories={allCategories}
          selectedTime={selectedTime}
          setSelectedTime={setSelectedTime}
          onMarkAllRead={handleMarkAsReadFeed}
          // Stays usable while a picked category loads, but not while its choices are out of date.
          filtersDisabled={
            !hasItemsForFeedType || (loading && categoriesView !== currentView)
          }
          timeFilterDisabled={loading}
          markAllReadDisabled={loading || filteredFeedItems.length === 0}
        />

        {/* Feed */}
        <div className="px-6">
          <section className="max-w-[1100px] mx-auto">
            {loading ? (
              <p className="text-gray-500">Loading feed...</p>
            ) : filteredFeedItems.length === 0 ? (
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
                {filteredFeedItems.map((item) => (
                  <div
                    key={item.item_id}
                    className="py-6 flex items-center hover:bg-[var(--hover)] transition"
                  >
                    <div className="flex-1 pr-4">
                      <div className="flex flex-wrap gap-2 mb-2">
                        {item.categories?.map((cat) => {
                          const { className, style } = getCategoryPresentation(
                            cat.name,
                          );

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

                      <a
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => markRead(item.item_id)}
                        className="text-[var(--accent)] hover:underline font-semibold"
                      >
                        {item.title}
                      </a>

                      {item.description && (
                        <p className="text-sm mt-1 line-clamp-3 text-[var(--text)]">
                          {item.description}
                        </p>
                      )}

                      <p className="text-xs text-gray-500 mt-4">
                        {item.source_name} •{" "}
                        {formatDate(item.pub_date)}
                      </p>
                    </div>

                    <Button
                      variant="ghost"
                      className="ml-4 shrink-0 h-14 w-14 p-0"
                      onClick={() => toggleSave(item.item_id)}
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
      </main>
    </div>
  );
}
