import { formatDate } from "@/lib/formatDate";
import { useCallback, useEffect, useState } from "react";
import { useParams, useLocation } from "react-router-dom";
import { Bookmark } from "lucide-react";

import {
  markSourceItemsRead,
} from "../services/user.service";
import { getSourceItems } from "../services/user.service";

import { useItemList } from "@/hooks/useItemList";

import { Button } from "@/components/ui/button";
import { getCategoryPresentation } from "../lib/categoryColors";
import { getCategoryNames } from "../lib/categoryNames";
import { getEmptyItemsMessage } from "../lib/emptyStateMessages";

import AppHeader from "@/components/layout/AppHeader";
import { useBlocklist } from "@/context/blocklistContext";
import { getAuthUserId } from "@/auth";

interface SourceItem {
  item_id: number;
  title: string;
  link: string;
  description: string;
  pub_date: string | Date;
  source_name: string;
  source_id: number;
  is_save: boolean;
  categories?: { name: string; color: string }[];
  feed_type: "rss" | "podcast";
  is_categorized?: boolean;
}

export default function SourcePage() {
  const { sourceId } = useParams<{ sourceId: string }>();
  const location = useLocation();

  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  // Another source starts with all categories. Resetting while rendering, not in an
  // effect, means the old category is never shown for the new source.
  const [categorySourceId, setCategorySourceId] = useState(sourceId);
  if (sourceId !== categorySourceId) {
    setCategorySourceId(sourceId);
    setSelectedCategory("All");
  }

  const userId = getAuthUserId();
  if (!userId) {
    return null;
  }

  const [uniqueCategories, setUniqueCategories] = useState<string[]>([]);
  const [feedType, setFeedType] = useState<"rss" | "podcast">("rss");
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

  useEffect(() => {
    const fromNav = (location.state as { feedType?: "rss" | "podcast" } | null)
      ?.feedType;

    if (fromNav === "rss" || fromNav === "podcast") {
      sessionStorage.setItem("activeFeedType", fromNav);
      setFeedType(fromNav);
    }
  }, [sourceId, location.state]);

  const { blocklist } = useBlocklist();

  const loadSourceItems = useCallback(async () => {
    const items: SourceItem[] = await getSourceItems(
      userId,
      Number(sourceId),
      selectedTime,
    );

    return {
      items,
      onShown: () => {
        const type = items[0]?.feed_type;
        if (type === "rss" || type === "podcast") {
          sessionStorage.setItem("activeFeedType", type);
          setFeedType(type);
        }
        setUniqueCategories(getCategoryNames(items));
      },
    };
  }, [userId, sourceId, selectedTime]);

  const { items, loading, reload, toggleSave, markRead } = useItemList(
    userId,
    loadSourceItems,
  );

  useEffect(() => {
    setSelectedCategory("All");
  }, [feedType]);

  const filterWithBlocklist = (items: SourceItem[], blocklist: string[]) =>
    items.filter((item) => {
      const t = (item.title || "").toLowerCase();
      const d = (item.description || "").toLowerCase();
      return !blocklist.some((w) => t.includes(w) || d.includes(w));
    });

  const handleMarkSourceRead = async () => {
    if (!sourceId) return;
    await markSourceItemsRead(userId, Number(sourceId));
    await reload();
  };

  const filteredItems = filterWithBlocklist(items, blocklist)
    .filter((i) => i.feed_type === feedType)
    .filter(
      (i) =>
        selectedCategory === "All" ||
        i.categories?.some((c) => c.name === selectedCategory),
    );

  return (
    <div className="flex min-h-screen w-full">
      <main className="flex-1 w-full">
        <AppHeader
          feedType={feedType}
          setFeedType={setFeedType}
          selectedCategory={selectedCategory}
          onCategorySelect={setSelectedCategory}
          categories={uniqueCategories}
          selectedTime={selectedTime}
          setSelectedTime={setSelectedTime}
          onMarkAllRead={handleMarkSourceRead}
          filtersDisabled={loading || !items.some((item) => item.feed_type === feedType)}
          timeFilterDisabled={loading}
          markAllReadDisabled={loading || filteredItems.length === 0}
        />

        {loading ? (
          <p className="px-6 pt-4 text-(--text-light)">Loading...</p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-[80vh] text-center">
            <p className="text-lg font-semibold">
              {getEmptyItemsMessage(feedType)}
            </p>
          </div>
        ) : (
          <>
            {/* items */}
            <div className="px-6">
              <section className="max-w-[1100px] mx-auto">
                <div className="flex flex-col divide-y divide-gray-300">
                  {filteredItems.length === 0 ? (
                    <div className="w-full text-center py-10 text-gray-400">
                      {getEmptyItemsMessage(feedType)}
                    </div>
                  ) : (
                    filteredItems.map((item) => (
                      <div
                        key={item.item_id}
                        className="py-6 flex justify-between items-center hover:bg-(--hover)"
                      >
                        <div className="flex-1 pr-4">
                          {item.categories && item.categories.length > 0 && (
                            <div className="flex flex-wrap gap-2 mb-2">
                              {item.categories.map((cat) => {
                                const p = getCategoryPresentation(cat.name);
                                return (
                                  <span
                                    key={cat.name}
                                    className={`text-[12px] px-2 py-0.5 rounded-full ${p.className}`}
                                    style={p.style}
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
                            onClick={() => markRead(item.item_id)}
                            className="text-(--accent) font-medium hover:underline"
                          >
                            {item.title}
                          </a>

                          {item.description && (
                            <p className="text-sm mt-1 line-clamp-3 text-(--text)">
                              {item.description}
                            </p>
                          )}

                          <p className="text-xs mt-4 text-(--text-light)">
                            {formatDate(item.pub_date)}
                          </p>
                        </div>

                        <Button
                          variant="ghost"
                          className="ml-4 shrink-0 h-12 w-12 p-0"
                          onClick={() => toggleSave(item.item_id)}
                        >
                          <Bookmark
                            size={20}
                            className={
                              item.is_save
                                ? "text-(--accent) fill-(--accent)"
                                : "text-gray-400"
                            }
                          />
                        </Button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
