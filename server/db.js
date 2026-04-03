import { open } from 'sqlite';
import sqlite3 from 'sqlite3';

let db = null;

export async function getDb() {
  if (!db) {
    db = await open({
      filename: './codex-pool.db',
      driver: sqlite3.Database
    });
  }
  return db;
}

// 为了保持兼容性，仍然导出 pool 对象，但内部使用 SQLite
export const pool = {
  query: async (sql, params = []) => {
    const database = await getDb();
    const rows = await database.all(sql, params);
    return [rows];
  },
  execute: async (sql, params = []) => {
    const database = await getDb();
    // 检查是否是 SELECT 语句
    if (sql.trim().toUpperCase().startsWith('SELECT')) {
      const rows = await database.all(sql, params);
      return [rows];
    } else {
      const result = await database.run(sql, params);
      return [result];
    }
  },
  end: async () => {
    if (db) {
      await db.close();
      db = null;
    }
  }
};
