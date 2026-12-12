// @ts-check
// The quoting history warehouse: TNI's quotes as tables for SQL, in a DuckDB file on the
// maintainer's computer (docs/quoting-history-database.md). Built from the usage log with the
// reviews' own definitions, so it counts what the weekly review counts: what a quote is
// (quoteSessions), a test run (testSessionsOf), how a quote ended on a carrier (quoteOutcomes) and
// each question's final answer (finalAnswers). The log stays the source of record: each run builds
// the whole file again from it (scripts/warehouse.mjs). warehouseRows is the step from events to
// rows; writeWarehouse writes them.

import { TABLES, schemaSql } from './warehouse/schema.mjs';

export { TABLES, VIEWS, schemaSql } from './warehouse/schema.mjs';
export { eventRows, warehouseRows } from './warehouse/rows.mjs';

/**
 * Writes a new DuckDB file: the schema, then every table's rows. The file must not exist yet
 * (scripts/warehouse.mjs builds beside the old one and swaps them).
 * @param {string} file
 * @param {Record<string, object[]>} tables  rows by table name (TABLES), each row by column name
 */
export async function writeWarehouse(file, tables) {
  const { DuckDBInstance, DuckDBTypeId } = await import('@duckdb/node-api');
  const instance = await DuckDBInstance.create(file);
  const db = await instance.connect();
  try {
    for (const sql of schemaSql()) await db.run(sql);
    for (const [name, rows] of Object.entries(tables)) {
      const { columns } = TABLES[name];
      const appender = await db.createAppender(name);
      const types = columns.map((_, i) => appender.columnType(i));
      for (const row of rows) {
        columns.forEach(([c], i) => {
          const v = row[c];
          if (v === null || v === undefined) appender.appendNull();
          else if (types[i].typeId === DuckDBTypeId.BOOLEAN) appender.appendBoolean(v);
          else if (types[i].typeId === DuckDBTypeId.INTEGER) appender.appendInteger(v);
          else if (types[i].typeId === DuckDBTypeId.DOUBLE) appender.appendDouble(v);
          else if (types[i].typeId === DuckDBTypeId.LIST) appender.appendList(v, types[i]);
          // VARCHAR and JSON as text; TIMESTAMPTZ from its ISO text.
          else appender.appendVarchar(typeof v === 'string' ? v : JSON.stringify(v));
        });
        appender.endRow();
      }
      appender.closeSync();
    }
    await db.run('CHECKPOINT');
  } finally {
    db.closeSync();
    instance.closeSync();
  }
}
