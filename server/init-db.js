import { getDb, pool } from './db.js';
import { createSeedAccounts, createSeedTasks, createSeedLogs, defaultSettings } from './seed-data.js';

async function createTables() {
  const db = await getDb();
  
  // 创建 accounts 表
  await db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id VARCHAR(64) PRIMARY KEY,
      account_id VARCHAR(64) NOT NULL,
      email VARCHAR(255) NOT NULL,
      auth_type TEXT NOT NULL,
      auth_data TEXT,
      status TEXT NOT NULL,
      is_current INTEGER NOT NULL DEFAULT 0,
      last_login_at DATETIME NOT NULL,
      total_tasks_completed INTEGER NOT NULL DEFAULT 0,
      success_rate REAL NOT NULL DEFAULT 0,
      session_start_at DATETIME NOT NULL,
      total_session_seconds INTEGER NOT NULL DEFAULT 0,
      requests_this_minute INTEGER NOT NULL DEFAULT 0,
      tokens_used_percent INTEGER NOT NULL DEFAULT 0,
      last_request_at DATETIME NOT NULL,
      uptime_percent REAL NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL
    )
  `);

  // 创建 tasks 表
  await db.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id VARCHAR(64) PRIMARY KEY,
      description TEXT NOT NULL,
      assigned_account_id VARCHAR(64) NULL,
      status TEXT NOT NULL,
      priority TEXT NOT NULL,
      result TEXT NULL,
      error_message TEXT NULL,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL,
      started_at DATETIME NULL,
      completed_at DATETIME NULL
    )
  `);

  // 创建 logs 表
  await db.exec(`
    CREATE TABLE IF NOT EXISTS logs (
      id VARCHAR(64) PRIMARY KEY,
      account_id VARCHAR(64) NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at DATETIME NOT NULL
    )
  `);

  // 创建 settings 表
  await db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY,
      strategy TEXT NOT NULL,
      auto_rotation INTEGER NOT NULL DEFAULT 1,
      rest_after_tasks INTEGER NOT NULL,
      cooldown_minutes INTEGER NOT NULL,
      rate_limit_buffer INTEGER NOT NULL,
      max_concurrent_tasks INTEGER NOT NULL,
      global_rate_limit INTEGER NOT NULL,
      auto_retry INTEGER NOT NULL DEFAULT 1,
      max_retries INTEGER NOT NULL,
      task_timeout_minutes INTEGER NOT NULL,
      auto_dispatch INTEGER NOT NULL DEFAULT 1,
      openclaw_endpoint VARCHAR(255) NOT NULL,
      openclaw_api_key VARCHAR(255) NOT NULL,
      codex_path VARCHAR(255) NOT NULL,
      trae_path VARCHAR(255) NOT NULL,
      mode TEXT NOT NULL,
      auto_launch INTEGER NOT NULL DEFAULT 0,
      updated_at DATETIME NOT NULL
    )
  `);
}

async function runMigrations() {
  const db = await getDb();
  
  try {
    const tableInfo = await db.all("PRAGMA table_info(accounts)");
    const columns = tableInfo.map(col => col.name);
    
    if (!columns.includes('auth_data')) {
      console.log('[Migration] Adding auth_data column to accounts table...');
      await db.exec('ALTER TABLE accounts ADD COLUMN auth_data TEXT');
      console.log('[Migration] auth_data column added successfully');
    }
    
    if (columns.includes('auth_file_path')) {
      console.log('[Migration] Removing auth_file_path column from accounts table...');
      await db.exec(`
        CREATE TABLE accounts_new (
          id VARCHAR(64) PRIMARY KEY,
          account_id VARCHAR(64) NOT NULL,
          email VARCHAR(255) NOT NULL,
          auth_type TEXT NOT NULL,
          auth_data TEXT,
          status TEXT NOT NULL,
          is_current INTEGER NOT NULL DEFAULT 0,
          last_login_at DATETIME NOT NULL,
          total_tasks_completed INTEGER NOT NULL DEFAULT 0,
          success_rate REAL NOT NULL DEFAULT 0,
          session_start_at DATETIME NOT NULL,
          total_session_seconds INTEGER NOT NULL DEFAULT 0,
          requests_this_minute INTEGER NOT NULL DEFAULT 0,
          tokens_used_percent INTEGER NOT NULL DEFAULT 0,
          last_request_at DATETIME NOT NULL,
          uptime_percent REAL NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL,
          updated_at DATETIME NOT NULL
        )
      `);
      
      await db.exec(`
        INSERT INTO accounts_new (
          id, account_id, email, auth_type, auth_data, status, is_current,
          last_login_at, total_tasks_completed, success_rate, session_start_at,
          total_session_seconds, requests_this_minute, tokens_used_percent,
          last_request_at, uptime_percent, created_at, updated_at
        )
        SELECT 
          id, account_id, email, auth_type, auth_data, status, is_current,
          last_login_at, total_tasks_completed, success_rate, session_start_at,
          total_session_seconds, requests_this_minute, tokens_used_percent,
          last_request_at, uptime_percent, created_at, updated_at
        FROM accounts
      `);
      
      await db.exec('DROP TABLE accounts');
      await db.exec('ALTER TABLE accounts_new RENAME TO accounts');
      console.log('[Migration] auth_file_path column removed successfully');
    }
  } catch (err) {
    console.error('[Migration] Error running migrations:', err.message);
  }
}

async function createIndexes() {
  const db = await getDb();
  const indexes = [
    'CREATE INDEX IF NOT EXISTS idx_accounts_is_current ON accounts (is_current)',
    'CREATE INDEX IF NOT EXISTS idx_accounts_status ON accounts (status)',
    'CREATE INDEX IF NOT EXISTS idx_logs_created_at ON logs (created_at)',
    'CREATE INDEX IF NOT EXISTS idx_logs_level ON logs (level)',
    'CREATE INDEX IF NOT EXISTS idx_logs_account_id ON logs (account_id)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_created_at ON tasks (created_at)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status)',
    'CREATE INDEX IF NOT EXISTS idx_tasks_assigned_account_id ON tasks (assigned_account_id)',
  ];
  for (const sql of indexes) {
    await db.exec(sql);
  }
}

async function seedAccounts() {
  const [rows] = await pool.query('SELECT COUNT(*) AS count FROM accounts');
  if (rows[0] && rows[0].count > 0) {
    return;
  }

  const accounts = createSeedAccounts();
  for (const account of accounts) {
    await pool.execute(
      `INSERT INTO accounts (
        id, account_id, email, auth_type, status, is_current,
        last_login_at, total_tasks_completed, success_rate, session_start_at,
        total_session_seconds, requests_this_minute, tokens_used_percent,
        last_request_at, uptime_percent, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        account.id,
        account.account_id,
        account.email,
        account.auth_type,
        account.status,
        account.is_current ? 1 : 0,
        account.last_login_at,
        account.total_tasks_completed,
        account.success_rate,
        account.session_start_at,
        account.total_session_seconds,
        account.requests_this_minute,
        account.tokens_used_percent,
        account.last_request_at,
        account.uptime_percent,
        account.created_at,
        account.updated_at,
      ],
    );
  }

  const tasks = createSeedTasks(accounts);
  for (const task of tasks) {
    await pool.execute(
      `INSERT INTO tasks (
        id, description, assigned_account_id, status, priority, result,
        error_message, retry_count, created_at, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        task.id,
        task.description,
        task.assigned_account_id,
        task.status,
        task.priority,
        task.result,
        task.error_message,
        task.retry_count,
        task.created_at,
        task.started_at,
        task.completed_at,
      ],
    );
  }

  const logs = createSeedLogs(accounts);
  for (const log of logs) {
    await pool.execute(
      'INSERT INTO logs (id, account_id, level, message, created_at) VALUES (?, ?, ?, ?, ?)',
      [log.id, log.account_id, log.level, log.message, log.created_at],
    );
  }
}

async function seedSettings() {
  const [rows] = await pool.query('SELECT COUNT(*) AS count FROM settings');
  if (rows[0] && rows[0].count > 0) {
    return;
  }

  await pool.execute(
    `INSERT INTO settings (
      id, strategy, auto_rotation, rest_after_tasks, cooldown_minutes, rate_limit_buffer,
      max_concurrent_tasks, global_rate_limit, auto_retry, max_retries, task_timeout_minutes,
      auto_dispatch, openclaw_endpoint, openclaw_api_key, codex_path, trae_path,
      mode, auto_launch, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      defaultSettings.strategy,
      defaultSettings.auto_rotation ? 1 : 0,
      defaultSettings.rest_after_tasks,
      defaultSettings.cooldown_minutes,
      defaultSettings.rate_limit_buffer,
      defaultSettings.max_concurrent_tasks,
      defaultSettings.global_rate_limit,
      defaultSettings.auto_retry ? 1 : 0,
      defaultSettings.max_retries,
      defaultSettings.task_timeout_minutes,
      defaultSettings.auto_dispatch ? 1 : 0,
      defaultSettings.openclaw_endpoint,
      defaultSettings.openclaw_api_key,
      defaultSettings.codex_path,
      defaultSettings.trae_path,
      defaultSettings.mode,
      defaultSettings.auto_launch ? 1 : 0,
    ],
  );
}

export async function initDatabase() {
  await createTables();
  await runMigrations();
  await createIndexes();

  // 仅在非生产环境插入示例数据
  if (process.env.NODE_ENV !== 'production') {
    await seedAccounts();
  }
  await seedSettings();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  initDatabase()
    .then(async () => {
      await pool.end();
      console.log('Database initialized');
    })
    .catch(async (error) => {
      console.error(error);
      await pool.end();
      process.exit(1);
    });
}
