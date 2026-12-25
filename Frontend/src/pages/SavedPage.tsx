import { formatDate } from "@/lib/formatDate";
import { useState, useEffect, useMemo } from "react";

import {
  allSavedItems,
  markItemRead,
  getSavedItemsByCategory,
} from "../services/user.service";
import { getCategoryPresentation } from "../lib/categoryColors";
import { getEmptyItemsMessage } from "../lib/emptyStateMessages";
import AppHeader from "@/components/layout/AppHeader";
import { getAuthUserId } from "@/auth";

interface SavedItems {
  item_id: number;
  title: string;
  link: string;
  description: string;
  pub_date: string;
  source_name: string;
  categories?: { name: string; color: string }[];
  feed_type: "rss" | "podcast";
}

export default function SavedPage() {
  const [savedItems, setSavedItems] = useState<SavedItems[]>([]);
  const [hasItemsForFeedType, setHasItemsForFeedType] = useState(false);
  const [loading, setLoading] = useState(true);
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

  // Fetch saved items
  useEffect(() => {
    if (!userId) return;

    // Set once the visitor has picked something else, so a slow reply can't replace it.
    let outdated = false;

    const fetchSavedItems = async () => {
      setLoading(true);
      try {
        const allData = await allSavedItems(userId, selectedTime);
        let data;

        if (selectedCategory === "All") {
          data = allData;
        } else {
          data = await getSavedItemsByCategory(
            userId,
            selectedCategory,
            selectedTime,
          );
        }

        if (outdated) return;
        setSavedItems(data);
        setCategoriesView(`${feedType}:${selectedTime}`);
        setHasItemsForFeedType(
          allData.some((item: SavedItems) => item.feed_type === feedType),
        );

        const uniqueCategories: string[] = Array.from(
          new Set(
            allData
              .filter((i: any) => i.feed_type === feedType)
              .flatMap((i: any) =>
                (i.categories || []).map((c: any) =>
                  c && c.name ? c.name : "Uncategorized",
                ),
              ),
          ),
        );
        setAllCategories(uniqueCategories);
      } catch (err) {
        console.error("Failed to load saved items:", err);
        // Don't leave the previous choice's articles under the new category.
        if (!outdated) setSavedItems([]);
      } finally {
        if (!outdated) setLoading(false);
      }
    };

    fetchSavedItems();
    return () => {
      outdated = true;
    };
  }, [userId, selectedCategory, selectedTime, feedType]);

  useEffect(() => {
    setSelectedCategory("All");
  }, [feedType]);

  const handleMarkAsReadSaved = async (itemId: number) => {
    try {
      await markItemRead(userId, itemId);
    } catch (err) {
      console.error("Failed to mark as read:", err);
    }
  };

  const handleCategorySelect = (category: string) => {
    setSelectedCategory(category);
  };

  const filteredSavedItems = useMemo(() => {
    return savedItems.filter((i) => i.feed_type === feedType);
  }, [savedItems, feedType]);

  const handleMarkAllReadSaved = async () => {
    try {
      for (const item of filteredSavedItems) {
        await markItemRead(userId, item.item_id);
      }
    } catch (err) {
      console.error("Failed to mark all as read:", err);
    }
  };

  const noSavedItems = !loading && savedItems.length === 0;

  return (
    <div>
      <AppHeader
        feedType={feedType}
        setFeedType={setFeedType}
        selectedCategory={selectedCategory}
        onCategorySelect={handleCategorySelect}
        categories={allCategories}
        selectedTime={selectedTime}
        setSelectedTime={setSelectedTime}
        onMarkAllRead={handleMarkAllReadSaved}
        filtersDisabled={
          !hasItemsForFeedType || (loading && categoriesView !== currentView)
        }
        timeFilterDisabled={loading}
        markAllReadDisabled={!hasItemsForFeedType || filteredSavedItems.length === 0}
      />
      {/* Empty state banner */}
      {noSavedItems ? (
        <div className="flex flex-col items-center justify-center w-full py-24">
          <img
            src="/savedImage.png"
            alt="Empty Saved Items"
            className="w-80 h-auto mb-6"
          />
          <p className="text-[var(--text)] text-center">
            {getEmptyItemsMessage(feedType)}{" "}
            <br />
            Found something worth keeping? Save it to build your personal
            library right here
          </p>
        </div>
      ) : (
        <>
          <div className="px-6">
            <section className="max-w-[1100px] mx-auto">
              {/* Saved items */}
              {loading ? (
                <p className="text-[var(--text-light)]">
                  Loading saved items...
                </p>
              ) : filteredSavedItems.length === 0 ? (
                <div className="w-full text-center py-10 text-gray-400">
                  {getEmptyItemsMessage(feedType)}
                </div>
              ) : (
                <div className="flex flex-col divide-y divide-gray-300 w-full max-w-full">
                  {filteredSavedItems.map((item) => (
                    <div
                      key={item.item_id}
                      className="py-6 flex items-start hover:bg-[var(--hover)] transition w-full max-w-full"
                    >
                      <div className="flex-1 pr-4">
                        <div className="flex flex-wrap gap-2 mb-2">
                          {item.categories?.map((cat) => {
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
                        <a
                          href={item.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => handleMarkAsReadSaved(item.item_id)}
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
                          <p className="text-xs text-[var(--text-light)] mt-4">
                            {item.source_name} •{" "}
                            {formatDate(item.pub_date)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
