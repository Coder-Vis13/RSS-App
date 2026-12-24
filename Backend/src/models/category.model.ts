import pool, { query } from '../config/db';
import { DEMO_BASELINE_EMAIL, DEMO_ITEMS_PER_SOURCE } from '../config/demo-sources';

export type SaveItemCategoriesResult = 'saved' | 'already-categorized' | 'missing-item';

export interface CategorizationBatchItem {
  item_id: number;
  title: string | null;
  description: string | null;
}

export interface PendingItem extends CategorizationBatchItem {
  /** Neither one of the demo's latest items nor prioritised. */
  is_backlog: boolean;
}

export const CategoryModel = {
  /**
   * The next uncategorized items of followed sources: the latest items of each
   * demo source, then `prioritisedItemIds`, then everything else, newest first.
   * Demo sources are the ones the baseline user follows, because the stored
   * feed URL can differ from the URL in DEMO_SOURCES.
   */
  async getPendingItems(options: {
    prioritisedItemIds: number[];
    excludedItemIds: number[];
    limit: number;
  }): Promise<PendingItem[]> {
    const result = await query<PendingItem>(
      `WITH demo_item AS (
         SELECT
           i.item_id,
           ROW_NUMBER() OVER (
             PARTITION BY i.source_id
             ORDER BY i.pub_date DESC, i.item_id DESC
           ) AS source_rank
         FROM item i
         JOIN user_source us ON us.source_id = i.source_id
         JOIN users u ON u.user_id = us.user_id
         WHERE u.email = $1
       )
       SELECT
         i.item_id,
         i.title,
         i.description,
         d.item_id IS NULL AND NOT (i.item_id = ANY($3::int[])) AS is_backlog
       FROM item i
       LEFT JOIN demo_item d ON d.item_id = i.item_id AND d.source_rank <= $2
       WHERE i.is_categorized = false
         AND btrim(i.title) <> ''
         AND EXISTS (SELECT 1 FROM user_source us WHERE us.source_id = i.source_id)
         AND NOT (i.item_id = ANY($4::int[]))
       ORDER BY
         d.source_rank ASC NULLS LAST,
         (i.item_id = ANY($3::int[])) DESC,
         i.pub_date DESC,
         i.item_id DESC
       LIMIT $5`,
      [
        DEMO_BASELINE_EMAIL,
        DEMO_ITEMS_PER_SOURCE,
        options.prioritisedItemIds,
        options.excludedItemIds,
        options.limit,
      ]
    );
    return result.rows;
  },

  async markItemsCategorized(itemIds: number[]): Promise<void> {
    if (itemIds.length === 0) return;
    await query(
      `UPDATE item
       SET is_categorized = true
       WHERE item_id = ANY($1::int[]) AND is_categorized = false`,
      [itemIds]
    );
  },

  async saveItemCategories(
    itemId: number,
    categories: string[]
  ): Promise<SaveItemCategoriesResult> {
    if (categories.length === 0) {
      throw new Error('Cannot mark an item categorized without valid categories');
    }

    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const item = await client.query<{ is_categorized: boolean }>(
        `SELECT is_categorized
         FROM item
         WHERE item_id = $1
         FOR UPDATE`,
        [itemId]
      );

      if (!item.rows[0]) {
        await client.query('COMMIT');
        return 'missing-item';
      }

      if (item.rows[0].is_categorized) {
        await client.query('COMMIT');
        return 'already-categorized';
      }

      // Replace any partial links from an earlier failed categorization attempt.
      await client.query('DELETE FROM item_category WHERE item_id = $1', [itemId]);

      for (const name of categories) {
        const category = await client.query<{ category_id: number }>(
          `INSERT INTO category (name)
           VALUES ($1)
           ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
           RETURNING category_id`,
          [name]
        );

        await client.query(
          `INSERT INTO item_category (item_id, category_id)
           VALUES ($1, $2)
           ON CONFLICT (item_id, category_id) DO NOTHING`,
          [itemId, category.rows[0].category_id]
        );
      }

      const updated = await client.query(
        `UPDATE item
         SET is_categorized = true
         WHERE item_id = $1 AND is_categorized = false
         RETURNING item_id`,
        [itemId]
      );

      if (!updated.rowCount) {
        throw new Error(`Could not mark item ${itemId} as categorized`);
      }

      await client.query('COMMIT');
      return 'saved';
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  },

  async category(name: string): Promise<number> {
    try {
      const result = await query(
        `INSERT INTO category (name)
        VALUES ($1)
        ON CONFLICT (name)
        DO UPDATE SET name = EXCLUDED.name
        RETURNING category_id;`,
        [name]
      );

      return result.rows[0].category_id;
    } catch (err) {
      console.error('Error in finding or creating category:', err);
      throw err;
    }
  },

  // Link an item to a category (avoid duplicate links)
  async linkItemCategory(itemId: number, categoryId: number): Promise<void> {
    try {
      await query(
        `INSERT INTO item_category (item_id, category_id)
        VALUES ($1, $2)
        ON CONFLICT (item_id, category_id) DO NOTHING;`,
        [itemId, categoryId]
      );
    } catch (err) {
      console.error('Error in linking category to item:', err);
      throw err;
    }
  },

  // get all categories for an item
  async getCategoriesForItem(itemId: number): Promise<string[]> {
    const result = await query(
      `SELECT c.name
      FROM category c
      INNER JOIN item_category ic ON ic.category_id = c.category_id
      WHERE ic.item_id = $1;`,
      [itemId]
    );
    return result.rows.map((r) => r.name);
  },
};
