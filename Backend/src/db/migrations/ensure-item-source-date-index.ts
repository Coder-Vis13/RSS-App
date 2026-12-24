import type { SchemaQuery } from '../createSchema';

/**
 * Lets the demo views read a source's latest items straight from the index.
 * The column order and directions must match their
 * `ORDER BY pub_date DESC, item_id DESC`.
 */
export async function ensureItemSourceDateIndex(query: SchemaQuery): Promise<void> {
  await query(`
    CREATE INDEX IF NOT EXISTS item_source_id_pub_date_idx
      ON item (source_id, pub_date DESC, item_id DESC);
  `);
}
