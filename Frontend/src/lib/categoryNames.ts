/** The names of all categories used by the items, each listed once. */
export function getCategoryNames(
  items: { categories?: { name: string }[] }[],
): string[] {
  return Array.from(
    new Set(items.flatMap((i) => i.categories?.map((c) => c.name) ?? [])),
  );
}
