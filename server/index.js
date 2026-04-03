import express from 'express';
import cors from 'cors';
import fs from 'fs/promises';
import fsSync from 'fs';
import path from 'path';
import os from 'os';
import { exec } from 'child_process';
import { promisify } from 'util';
import fetch from 'node-fetch';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { config } from './config.js';
import { initDatabase } from './init-db.js';
import { pool } from './db.js';

const execAsync = promisify(exec);

function getProxyAgent() {
  if (!config.proxy.enabled) return undefined;
  return new HttpsProxyAgent(`http://${config.proxy.host}:${config.proxy.port}`);
}

// ─────────────────────────────────────────────
// 工具函数
// ─────────────────────────────────────────────

/**
 * 包装 async 路由，自动捕获异常交给 Express error handler
 */
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/**
 * 展开路径中的 ~ 为用户主目录
 */
function expandPath(filePath) {
  if (filePath.startsWith('~/')) {
    return path.join(os.homedir(), filePath.slice(2));
  }
  return filePath;
}

/**
 * 解码 JWT payload（不验证签名，只读取数据）
 */
function decodeJwtPayload(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const padded = parts[1] + '='.repeat((4 - parts[1].length % 4) % 4);
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * 将 auth_data 写入 ~/.codex/auth.json
 */
async function switchAuthData(authData) {
  if (!authData) return { ok: false, reason: 'auth_data 为空' };

  const defaultAuthDir = path.join(os.homedir(), '.codex');
  const dest = path.join(defaultAuthDir, 'auth.json');

  try {
    await fs.mkdir(defaultAuthDir, { recursive: true });
    await fs.writeFile(dest, JSON.stringify(authData, null, 2));

    const openclawResult = await syncOpenClawAuth(null, authData);
    return { ok: true, dest, openclaw: openclawResult };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

/**
 * 将账号的 OAuth token 同步到 OpenClaw 的 auth-profiles.json
 * 这样 OpenClaw 重启后就会用新账号
 */
async function syncOpenClawAuth(authFileSrc, authDataOverride = null) {
  const openclawAuthPath = path.join(os.homedir(), '.openclaw', 'agents', 'main', 'agent', 'auth-profiles.json');

  try {
    await fs.access(openclawAuthPath);
  } catch {
    return { ok: false, reason: 'openclaw auth-profiles.json 不存在' };
  }

  try {
    let authData = authDataOverride;
    if (!authData && authFileSrc) {
      authData = JSON.parse(await fs.readFile(authFileSrc, 'utf8'));
    }
    if (!authData) return { ok: false, reason: 'no auth data provided' };
    
    const accessToken = authData.tokens?.access_token;
    const refreshToken = authData.tokens?.refresh_token;
    if (!accessToken) return { ok: false, reason: 'no access_token in auth data' };

    // 从 JWT 解析 accountId 和过期时间
    const payload = decodeJwtPayload(accessToken);
    const accountId = payload?.['https://api.openai.com/auth']?.chatgpt_account_id ?? null;
    const expiresAt = payload?.exp ? payload.exp * 1000 : Date.now() + 864000000; // 默认 10 天

    // 读取 OpenClaw auth-profiles
    const profiles = JSON.parse(await fs.readFile(openclawAuthPath, 'utf8'));

    // 更新 openai-codex:default profile
    if (!profiles.profiles) profiles.profiles = {};
    profiles.profiles['openai-codex:default'] = {
      type: 'oauth',
      provider: 'openai-codex',
      access: accessToken,
      refresh: refreshToken || '',
      expires: expiresAt,
      accountId: accountId || '',
    };

    // 清除 cooldown 状态
    if (profiles.usageStats?.['openai-codex:default']) {
      delete profiles.usageStats['openai-codex:default'].cooldownUntil;
      delete profiles.usageStats['openai-codex:default'].lastFailureAt;
      profiles.usageStats['openai-codex:default'].errorCount = 0;
      profiles.usageStats['openai-codex:default'].failureCounts = {};
    }
    // 同样清除 openai:default 的 cooldown（因为它们共享限额）
    if (profiles.usageStats?.['openai:default']) {
      delete profiles.usageStats['openai:default'].cooldownUntil;
      delete profiles.usageStats['openai:default'].lastFailureAt;
      profiles.usageStats['openai:default'].errorCount = 0;
      profiles.usageStats['openai:default'].failureCounts = {};
    }

    // 写回文件
    await fs.writeFile(openclawAuthPath, JSON.stringify(profiles, null, 2));
    return { ok: true, email: payload?.['https://api.openai.com/profile']?.email };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

// ─────────────────────────────────────────────
// OpenClaw 进程管理
// ─────────────────────────────────────────────

const OPENCLAW_AUTH_PATH = path.join(os.homedir(), '.openclaw', 'agents', 'main', 'agent', 'auth-profiles.json');
const OPENCLAW_CONFIG_PATH = path.join(os.homedir(), '.openclaw', 'openclaw.json');

/**
 * 读取 OpenClaw 网关配置（端口 + token），用于 API 调用
 */
async function getOpenClawGatewayConfig() {
  try {
    const data = await fs.readFile(OPENCLAW_CONFIG_PATH, 'utf8');
    const cfg = JSON.parse(data);
    return {
      port: cfg.gateway?.port || 18789,
      token: cfg.gateway?.auth?.token || '',
    };
  } catch {
    return { port: 18789, token: '' };
  }
}

/**
 * 尝试通过 OpenClaw Gateway API 触发 auth profile 重新加载
 * 如果 API 不可用，则回退到重启进程
 */
async function reloadOpenClaw() {
  const gw = await getOpenClawGatewayConfig();

  // 1. 先尝试 Gateway API（软重载，不中断正在运行的任务）
  try {
    const resp = await fetch(`http://127.0.0.1:${gw.port}/api/auth/reload`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${gw.token}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(3000),
    });
    if (resp.ok) {
      return { ok: true, method: 'gateway_api' };
    }
  } catch { /* Gateway 不可用或无此接口，继续回退 */ }

  // 2. 回退：重启 OpenClaw 进程
  return restartOpenClawProcess();
}

/**
 * 强制重启 OpenClaw 进程
 * 发送 SIGTERM 让它优雅退出，依赖 launchd/用户手动重新启动
 */
async function restartOpenClawProcess() {
  try {
    // 查找 OpenClaw 主进程（排除 grep 自身）
    const { stdout } = await execAsync("pgrep -f 'openclaw.*main' || pgrep -f 'openclaw serve' || pgrep -f 'openclaw$'");
    const pids = stdout.trim().split('\n').filter(Boolean);

    if (pids.length === 0) {
      return { ok: false, reason: 'openclaw_not_running' };
    }

    // 发送 SIGTERM（优雅退出）
    for (const pid of pids) {
      try {
        await execAsync(`kill -TERM ${pid.trim()}`);
      } catch { /* 进程可能已退出 */ }
    }

    // 等待进程退出
    await new Promise(resolve => setTimeout(resolve, 2000));

    // 尝试重启（如果有 openclaw 命令可用）
    try {
      // 后台启动 openclaw，不阻塞当前进程
      exec('nohup openclaw serve &>/dev/null &');
      return { ok: true, method: 'process_restart', pids };
    } catch {
      // 如果 openclaw 命令不在 PATH 里，告诉用户手动重启
      return { ok: true, method: 'process_killed', pids, note: 'OpenClaw 进程已终止，请手动重启' };
    }
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

// ─────────────────────────────────────────────
// auth-profiles.json 文件监控
// 检测 OpenClaw 是否覆写了 Pool Manager 的更改
// ─────────────────────────────────────────────

let expectedAccountId = null; // Pool Manager 期望的当前 accountId
let authFileWatcher = null;

/**
 * 设置期望的 accountId，用于监控
 */
function setExpectedAccountId(accountId) {
  expectedAccountId = accountId;
}

/**
 * 启动文件监控：检测 auth-profiles.json 被 OpenClaw 覆写
 */
function startAuthFileWatcher() {
  if (authFileWatcher) return; // 已经在监控

  try {
    authFileWatcher = fsSync.watch(OPENCLAW_AUTH_PATH, { persistent: false }, async (eventType) => {
      if (eventType !== 'change' || !expectedAccountId) return;

      // 防抖：等 500ms 后再检查（文件可能被多次写入）
      setTimeout(async () => {
        try {
          const data = await fs.readFile(OPENCLAW_AUTH_PATH, 'utf8');
          const profiles = JSON.parse(data);
          const currentToken = profiles.profiles?.['openai-codex:default']?.access;
          if (!currentToken) return;

          const payload = decodeJwtPayload(currentToken);
          const fileAccountId = payload?.['https://api.openai.com/auth']?.chatgpt_account_id;

          if (fileAccountId && fileAccountId !== expectedAccountId) {
            console.warn(`[文件监控] auth-profiles.json 被覆写！期望=${expectedAccountId}，实际=${fileAccountId}，正在修复...`);
            await createLog({
              level: 'warn',
              message: `[文件监控] OpenClaw 覆写了 auth-profiles.json (${fileAccountId})，正在恢复`,
            });

            // 重新获取当前活跃账号并覆写回来
            const [activeRows] = await pool.query("SELECT * FROM accounts WHERE is_current = TRUE LIMIT 1");
            if (activeRows.length) {
              const activeAccount = activeRows[0];
              let authData = null;
              if (activeAccount.auth_data) {
                try {
                  authData = typeof activeAccount.auth_data === 'string' ? JSON.parse(activeAccount.auth_data) : activeAccount.auth_data;
                } catch { /* ignore */ }
              }
              if (authData) {
                await syncOpenClawAuth(null, authData);
                await reloadOpenClaw();
              }
            }
          }
        } catch { /* 文件解析失败，忽略 */ }
      }, 500);
    });
    console.log('[文件监控] 已启动 auth-profiles.json 监控');
  } catch (err) {
    console.warn('[文件监控] 无法监控 auth-profiles.json:', err.message);
  }
}

async function createLog({ accountId = null, level = 'info', message }) {
  await pool.execute(
    'INSERT INTO logs (id, account_id, level, message, created_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)',
    [crypto.randomUUID(), accountId, level, message],
  );
}

// ─────────────────────────────────────────────
// 轮换策略
// ─────────────────────────────────────────────

/**
 * 根据配置的策略选择下一个账号
 * @param {Array} allAccounts - 所有可用账号
 * @param {string} currentId - 当前活跃账号 ID
 * @param {string} strategy - 轮换策略
 * @returns {object|null} 下一个账号
 */
function pickNextAccount(allAccounts, currentId, strategy = 'round_robin') {
  const candidates = allAccounts.filter(a => a.id !== currentId && a.status !== 'error');
  if (candidates.length === 0) return null;

  switch (strategy) {
    case 'least_used': {
      // 按 tokens_used_percent 升序，取最低的
      candidates.sort((a, b) => a.tokens_used_percent - b.tokens_used_percent);
      return candidates[0];
    }
    case 'random': {
      return candidates[Math.floor(Math.random() * candidates.length)];
    }
    case 'priority_based': {
      // team > plus > free，同类型按 tokens_used_percent 升序
      const typeOrder = { team: 0, plus: 1, free: 2 };
      candidates.sort((a, b) => {
        const typeDiff = (typeOrder[a.auth_type] ?? 9) - (typeOrder[b.auth_type] ?? 9);
        return typeDiff !== 0 ? typeDiff : a.tokens_used_percent - b.tokens_used_percent;
      });
      return candidates[0];
    }
    case 'round_robin':
    default: {
      const idx = allAccounts.findIndex(a => a.id === currentId);
      // 从当前位置往后找到第一个可用的
      for (let i = 1; i <= allAccounts.length; i++) {
        const next = allAccounts[(idx + i) % allAccounts.length];
        if (next.id !== currentId && next.status !== 'error') return next;
      }
      return candidates[0];
    }
  }
}

/**
 * 执行账号切换的通用逻辑（更新数据库 + 切换 auth 文件 + 重载 OpenClaw）
 */
async function performAccountSwitch(nextAccount, reason) {
  let authData = null;
  
  if (nextAccount.auth_data) {
    try {
      authData = typeof nextAccount.auth_data === 'string' ? JSON.parse(nextAccount.auth_data) : nextAccount.auth_data;
    } catch { /* 忽略 */ }
  }
  
  if (!authData) {
    console.error(`[performAccountSwitch] 账号 ${nextAccount.account_id} 没有 auth_data`);
    return;
  }
  
  await switchAuthData(authData);
  
  await pool.execute("UPDATE accounts SET is_current = FALSE, status = CASE WHEN status = 'active' THEN 'idle' ELSE status END, updated_at = CURRENT_TIMESTAMP");
  await pool.execute("UPDATE accounts SET is_current = TRUE, status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [nextAccount.id]);
  await createLog({ accountId: nextAccount.id, message: reason });

  try {
    const payload = decodeJwtPayload(authData.tokens?.access_token);
    const accId = payload?.['https://api.openai.com/auth']?.chatgpt_account_id;
    if (accId) setExpectedAccountId(accId);
  } catch { /* 忽略 */ }

  const reloadResult = await reloadOpenClaw();
  if (reloadResult.ok) {
    await createLog({ accountId: nextAccount.id, message: `[OpenClaw] 已重载 (${reloadResult.method})` });
  } else {
    await createLog({ accountId: nextAccount.id, level: 'warn', message: `[OpenClaw] 重载失败: ${reloadResult.reason}` });
  }
}

// ─────────────────────────────────────────────
// Codex 用量检测（共用核心逻辑）
// ─────────────────────────────────────────────

/**
 * 用某个账号的 token 调 Codex API，返回用量 header。
 * 始终返回对象: { ok, error?, status?, primary_used?, secondary_used?, ... }
 */
async function fetchUsageForAccount(account) {
  let authData = null;
  
  if (account.auth_data) {
    try {
      authData = typeof account.auth_data === 'string' ? JSON.parse(account.auth_data) : account.auth_data;
    } catch {
      return { ok: false, error: 'invalid_auth_data' };
    }
  }
  
  if (!authData) {
    return { ok: false, error: 'no_auth_data' };
  }

  const accessToken = authData.tokens?.access_token;
  if (!accessToken) return { ok: false, error: 'no_access_token' };

  try {
    console.log(`[fetchUsageForAccount] 尝试获取账号 ${account.account_id} 的用量信息`);
    
    const proxyAgent = getProxyAgent();
    
    const resp = await fetch('https://chatgpt.com/backend-api/codex/responses', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'Accept': 'text/event-stream',
      },
      body: JSON.stringify({
        model: 'gpt-5.3-codex',
        instructions: 'Reply with one word only.',
        input: [{ role: 'user', content: 'hi' }],
        stream: true,
        store: false,
      }),
      signal: AbortSignal.timeout(20000),
      agent: proxyAgent,
    });

    // 即使 429/401 也先读 header（可能有用量数据）
    const h = resp.headers;
    const pUsed = h.get('x-codex-primary-used-percent');
    const sUsed = h.get('x-codex-secondary-used-percent');
    const pResetAt = h.get('x-codex-primary-reset-at');
    const sResetAt = h.get('x-codex-secondary-reset-at');
    const pMins = h.get('x-codex-primary-window-minutes');
    const sMins = h.get('x-codex-secondary-window-minutes');
    const planType = h.get('x-codex-plan-type');

    const usageData = (pUsed != null || sUsed != null) ? {
      primary_used: Number(pUsed ?? 0),
      secondary_used: Number(sUsed ?? 0),
      plan_type: planType,
      primary: { used_percent: Number(pUsed ?? 0), window_minutes: pMins ? Number(pMins) : 300, resets_at: pResetAt ? new Date(Number(pResetAt) * 1000).toISOString() : null },
      secondary: { used_percent: Number(sUsed ?? 0), window_minutes: sMins ? Number(sMins) : 10080, resets_at: sResetAt ? new Date(Number(sResetAt) * 1000).toISOString() : null },
    } : null;

    if (resp.status === 429) {
      return { ok: false, error: 'rate_limited', status: 429, ...usageData };
    }
    if (resp.status === 401) {
      return { ok: false, error: 'token_invalid', status: 401 };
    }
    if (!resp.ok) {
      return { ok: false, error: `http_${resp.status}`, status: resp.status, ...usageData };
    }
    if (!usageData) {
      return { ok: false, error: 'no_usage_headers' };
    }
    return { ok: true, ...usageData };
  } catch (err) {
    console.error(`[fetchUsageForAccount] 账号 ${account.account_id} 获取用量失败:`, err);
    console.error(`[fetchUsageForAccount] 错误详情:`, err.stack);
    return { ok: false, error: err.message };
  }
}

/**
 * check-usage / refresh-codex-usage 的共用处理逻辑
 * 返回最终 JSON 响应体
 */
async function handleUsageCheck(id) {
  const [rows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
  if (!rows.length) return { _status: 404, message: '账号不存在' };

  const account = rows[0];
  const usage = await fetchUsageForAccount(account);

  if (usage.error === 'rate_limited') {
    await pool.execute("UPDATE accounts SET status = 'rate_limited', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
    await createLog({ accountId: id, level: 'warn', message: `Codex 已限额 (5h=${usage.primary_used ?? '?'}% 周=${usage.secondary_used ?? '?'}%)` });
    return {
      ok: false, rate_limited: true, status: 429,
      primary: usage.primary ?? null,
      secondary: usage.secondary ?? null,
      fetched_at: new Date().toISOString(),
    };
  }

  if (usage.error === 'token_invalid') {
    await pool.execute("UPDATE accounts SET status = 'error', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
    await createLog({ accountId: id, level: 'error', message: 'Token 已失效 (401)' });
    return { ok: false, status: 401, error: 'token_invalid' };
  }

  if (!usage.ok) {
    await createLog({ accountId: id, level: 'error', message: `检测失败: ${usage.error}` });
    return { ok: false, error: usage.error };
  }

  // 成功：更新状态 + 返回用量
  if (account.status === 'error' || account.status === 'rate_limited') {
    await pool.execute("UPDATE accounts SET status = 'idle', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
  }
  await createLog({ accountId: id, message: `Codex 可用 (5h=${usage.primary_used}% 周=${usage.secondary_used}%)` });
  return {
    ok: true, status: 200,
    primary: usage.primary,
    secondary: usage.secondary,
    plan_type: usage.plan_type,
    fetched_at: new Date().toISOString(),
  };
}

// ─────────────────────────────────────────────
// Express 应用
// ─────────────────────────────────────────────

const app = express();

app.use(cors({ origin: config.frontendOrigin }));
app.use(express.json());

function mapAccount(row) {
  return {
    ...row,
    is_current: Boolean(row.is_current),
    success_rate: Number(row.success_rate),
    uptime_percent: Number(row.uptime_percent),
  };
}

function mapTask(row) {
  return {
    ...row,
    assigned_account_name: row.assigned_account_name || undefined,
  };
}

// ─── Health ───

app.get('/api/health', asyncHandler(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
}));

// ─── Accounts ───

app.get('/api/accounts', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query('SELECT * FROM accounts ORDER BY is_current DESC, account_id ASC');
  res.json(rows.map(mapAccount));
}));

app.post('/api/accounts', asyncHandler(async (req, res) => {
  const body = req.body;
  const id = crypto.randomUUID();
  
  let authDataStr = null;
  if (body.auth_data) {
    try {
      if (typeof body.auth_data === 'string') {
        JSON.parse(body.auth_data);
        authDataStr = body.auth_data;
      } else {
        authDataStr = JSON.stringify(body.auth_data);
      }
    } catch {
      return res.status(400).json({ message: 'auth_data 格式无效，必须是有效的 JSON' });
    }
  }
  
  if (!authDataStr) {
    return res.status(400).json({ message: 'auth_data 是必需的' });
  }
  
  await pool.execute(
    `INSERT INTO accounts (
      id, account_id, email, auth_type, auth_data, status, is_current,
      last_login_at, total_tasks_completed, success_rate, session_start_at,
      total_session_seconds, requests_this_minute, tokens_used_percent,
      last_request_at, uptime_percent, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'idle', FALSE, CURRENT_TIMESTAMP, 0, 100, CURRENT_TIMESTAMP, 0, 0, 0, CURRENT_TIMESTAMP, 100, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [id, body.account_id, body.email, body.auth_type, authDataStr],
  );
  await createLog({ accountId: id, message: `Account ${body.account_id} added` });
  const [rows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
  res.status(201).json(mapAccount(rows[0]));
}));

app.put('/api/accounts/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const body = req.body;
  
  const [existingRows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
  if (existingRows.length === 0) {
    return res.status(404).json({ message: '账号不存在' });
  }
  
  const updates = [];
  const values = [];
  
  if (body.account_id !== undefined) {
    updates.push('account_id = ?');
    values.push(body.account_id);
  }
  if (body.email !== undefined) {
    updates.push('email = ?');
    values.push(body.email);
  }
  if (body.auth_type !== undefined) {
    updates.push('auth_type = ?');
    values.push(body.auth_type);
  }
  if (body.auth_data !== undefined) {
    updates.push('auth_data = ?');
    try {
      let authDataStr = null;
      if (body.auth_data) {
        if (typeof body.auth_data === 'string') {
          JSON.parse(body.auth_data);
          authDataStr = body.auth_data;
        } else {
          authDataStr = JSON.stringify(body.auth_data);
        }
      }
      values.push(authDataStr);
    } catch {
      return res.status(400).json({ message: 'auth_data 格式无效' });
    }
  }
  
  if (updates.length > 0) {
    updates.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    await pool.execute(`UPDATE accounts SET ${updates.join(', ')} WHERE id = ?`, values);
  }
  
  await createLog({ accountId: id, message: `Account updated` });
  const [rows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
  res.json(mapAccount(rows[0]));
}));

app.patch('/api/accounts/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { action } = req.body;

  if (action === 'setActive') {
    const [targetRows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
    if (targetRows.length === 0) {
      return res.status(404).json({ message: '账号不存在' });
    }
    const targetAccount = targetRows[0];

    // 复用 performAccountSwitch()，避免逻辑重复
    await performAccountSwitch(targetAccount, `手动切换至 ${targetAccount.account_id}`);
  } else if (action === 'pause') {
    await pool.execute("UPDATE accounts SET status = 'idle', is_current = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [id]);
    await createLog({ accountId: id, level: 'warn', message: 'Account paused' });
  } else if (action === 'reset') {
    await pool.execute(
      'UPDATE accounts SET status = ?, requests_this_minute = 0, tokens_used_percent = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      ['idle', id],
    );
    await createLog({ accountId: id, message: 'Account reset' });
  } else {
    return res.status(400).json({ message: 'Unsupported action' });
  }

  const [rows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
  res.json(mapAccount(rows[0]));
}));

app.delete('/api/accounts/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  await pool.execute('DELETE FROM accounts WHERE id = ?', [id]);
  await createLog({ level: 'warn', message: `Account ${id} removed` });
  res.status(204).end();
}));

// 清空所有账号（用于清除假数据）
app.delete('/api/accounts', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query('SELECT COUNT(*) AS count FROM accounts');
  const count = rows[0].count;
  await pool.query('DELETE FROM accounts');
  await createLog({ level: 'warn', message: `已清空全部 ${count} 个账号` });
  res.status(204).end();
}));

// 读取账号 auth 文件，解析邮箱 / 套餐 / token 有效期 / OpenAI 用量
app.get('/api/accounts/:id', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const [rows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
  if (rows.length === 0) {
    return res.status(404).json({ message: '账号不存在' });
  }
  res.json(mapAccount(rows[0]));
}));

app.get('/api/accounts/:id/auth-info', asyncHandler(async (req, res) => {
  const { id } = req.params;
  const [rows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [id]);
  if (!rows.length) return res.status(404).json({ message: '账号不存在' });

  const account = rows[0];
  
  let authData = null;
  
  if (account.auth_data) {
    try {
      authData = typeof account.auth_data === 'string' ? JSON.parse(account.auth_data) : account.auth_data;
    } catch {
      return res.json({ error: 'invalid_auth_data' });
    }
  }
  
  if (!authData) {
    return res.json({ error: 'no_auth_data' });
  }

  const idToken = authData.tokens?.id_token;
  const accessToken = authData.tokens?.access_token;

  // 从 JWT 解析基本信息
  let email = null, plan_type = null, token_expires_at = null;
  if (idToken) {
    const decoded = decodeJwtPayload(idToken);
    if (decoded) {
      email = decoded.email;
      plan_type = decoded['https://api.openai.com/auth']?.chatgpt_plan_type ?? null;
    }
  }

  if (accessToken) {
    const decoded = decodeJwtPayload(accessToken);
    if (decoded?.exp) {
      token_expires_at = new Date(decoded.exp * 1000).toISOString();
      if (!email && decoded['https://api.openai.com/profile']?.email) {
        email = decoded['https://api.openai.com/profile'].email;
      }
      if (!plan_type && decoded['https://api.openai.com/auth']?.chatgpt_plan_type) {
        plan_type = decoded['https://api.openai.com/auth'].chatgpt_plan_type;
      }
    }
  }

  // 尝试调用 OpenAI API 获取账号用量（5小时 / 周限制）
  let usage = null;
  if (accessToken) {
    try {
      const proxyAgent = getProxyAgent();
      
      const resp = await fetch('https://chatgpt.com/backend-api/accounts/check/v4-2023-04-27', {
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        },
        signal: AbortSignal.timeout(6000),
        agent: proxyAgent,
      });
      if (resp.ok) {
        const data = await resp.json();
        const limits = data?.account_plan?.is_paid_subscription_active !== undefined ? data : null;
        if (limits) {
          usage = {
            plan: limits.account_plan?.plan_type,
            is_paid: limits.account_plan?.is_paid_subscription_active,
            message_cap: limits.message_cap ?? null,
            message_cap_rollover: limits.message_cap_rollover ?? null,
          };
        }
      }
    } catch { /* 网络超时或接口不可用，忽略 */ }
  }

  res.json({
    email,
    plan_type,
    token_expires_at,
    last_refresh: authData.last_refresh ?? null,
    usage,
  });
}));

// 检测账号可用性 + 获取实时用量（共用 handleUsageCheck）
app.post('/api/accounts/:id/check-usage', asyncHandler(async (req, res) => {
  const result = await handleUsageCheck(req.params.id);
  const httpStatus = result._status || 200;
  delete result._status;
  res.status(httpStatus).json(result);
}));

// 刷新用量（转发到共用逻辑）
app.post('/api/accounts/:id/refresh-codex-usage', asyncHandler(async (req, res) => {
  const result = await handleUsageCheck(req.params.id);
  const httpStatus = result._status || 200;
  delete result._status;
  res.status(httpStatus).json(result);
}));

// ─── Tasks ───

app.get('/api/tasks', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query(`
    SELECT tasks.*, accounts.account_id AS assigned_account_name
    FROM tasks
    LEFT JOIN accounts ON accounts.id = tasks.assigned_account_id
    ORDER BY tasks.created_at DESC
  `);
  res.json(rows.map(mapTask));
}));

app.post('/api/tasks', asyncHandler(async (req, res) => {
  const { description, priority, account } = req.body;
  let assignedAccountId = null;

  if (account && account !== 'auto') {
    assignedAccountId = account;
  } else {
    const [accounts] = await pool.query("SELECT id FROM accounts WHERE status IN ('active', 'idle') ORDER BY is_current DESC, updated_at ASC LIMIT 1");
    assignedAccountId = accounts[0]?.id || null;
  }

  const id = crypto.randomUUID();
  await pool.execute(
    `INSERT INTO tasks (
      id, description, assigned_account_id, status, priority, result,
      error_message, retry_count, created_at, started_at, completed_at
    ) VALUES (?, ?, ?, 'queued', ?, NULL, NULL, 0, CURRENT_TIMESTAMP, NULL, NULL)`,
    [id, description, assignedAccountId, priority],
  );
  await createLog({ accountId: assignedAccountId, message: `Task created: ${description}` });

  const [rows] = await pool.query(`
    SELECT tasks.*, accounts.account_id AS assigned_account_name
    FROM tasks
    LEFT JOIN accounts ON accounts.id = tasks.assigned_account_id
    WHERE tasks.id = ?
  `, [id]);
  res.status(201).json(mapTask(rows[0]));
}));

app.post('/api/tasks/batch-retry', asyncHandler(async (req, res) => {
  const ids = req.body.ids || [];
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.json({ updated: 0 });
  }

  await pool.query(`UPDATE tasks SET status = 'queued', retry_count = retry_count + 1, error_message = NULL, result = NULL WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  await createLog({ level: 'info', message: `${ids.length} tasks queued for retry` });
  res.json({ updated: ids.length });
}));

app.post('/api/tasks/batch-cancel', asyncHandler(async (req, res) => {
  const ids = req.body.ids || [];
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.json({ deleted: 0 });
  }

  await pool.query(`DELETE FROM tasks WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
  await createLog({ level: 'warn', message: `${ids.length} tasks cancelled` });
  res.json({ deleted: ids.length });
}));

// ─── Logs（支持 limit 参数） ───

app.get('/api/logs', asyncHandler(async (req, res) => {
  const { level = 'all', account = 'all', limit } = req.query;
  let sql = `
    SELECT logs.*, accounts.account_id AS account_name
    FROM logs
    LEFT JOIN accounts ON accounts.id = logs.account_id
    WHERE 1 = 1
  `;
  const params = [];

  if (level !== 'all') {
    sql += ' AND logs.level = ?';
    params.push(level);
  }
  if (account !== 'all') {
    sql += ' AND accounts.account_id = ?';
    params.push(account);
  }

  sql += ' ORDER BY logs.created_at ASC';

  // 支持 limit 参数（用于 Dashboard 只拉最近 N 条）
  if (limit && Number(limit) > 0) {
    // 要最近的 N 条但按 ASC 排列：用子查询
    sql = `SELECT * FROM (${sql.replace('ASC', 'DESC')} LIMIT ?) AS sub ORDER BY created_at ASC`;
    params.push(Number(limit));
  }

  const [rows] = await pool.query(sql, params);
  res.json(rows);
}));

app.delete('/api/logs', asyncHandler(async (_req, res) => {
  await pool.query('DELETE FROM logs');
  res.status(204).end();
}));

// ─── Settings ───

app.get('/api/settings', asyncHandler(async (_req, res) => {
  const [rows] = await pool.query('SELECT * FROM settings WHERE id = 1');
  const { id, updated_at, ...settings } = rows[0];
  res.json(settings);
}));

app.put('/api/settings', asyncHandler(async (req, res) => {
  const body = req.body;
  await pool.execute(
    `UPDATE settings SET
      strategy = ?, auto_rotation = ?, rest_after_tasks = ?, cooldown_minutes = ?,
      rate_limit_buffer = ?, max_concurrent_tasks = ?, global_rate_limit = ?,
      auto_retry = ?, max_retries = ?, task_timeout_minutes = ?, auto_dispatch = ?,
      openclaw_endpoint = ?, openclaw_api_key = ?, codex_path = ?, trae_path = ?,
      mode = ?, auto_launch = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = 1`,
    [
      body.strategy,
      body.auto_rotation,
      body.rest_after_tasks,
      body.cooldown_minutes,
      body.rate_limit_buffer,
      body.max_concurrent_tasks,
      body.global_rate_limit,
      body.auto_retry,
      body.max_retries,
      body.task_timeout_minutes,
      body.auto_dispatch,
      body.openclaw_endpoint,
      body.openclaw_api_key,
      body.codex_path,
      body.trae_path,
      body.mode,
      body.auto_launch,
    ],
  );
  await createLog({ level: 'info', message: 'Settings updated' });
  res.json(body);
}));

// ─── Actions（使用轮换策略） ───

app.post('/api/actions/rotate', asyncHandler(async (_req, res) => {
  const [accounts] = await pool.query("SELECT * FROM accounts WHERE status != 'error' ORDER BY account_id ASC");
  if (accounts.length === 0) {
    return res.status(400).json({ message: 'No accounts available' });
  }

  const currentAccount = accounts.find(a => a.is_current);

  // 读取策略配置
  const [settingsRows] = await pool.query('SELECT strategy FROM settings WHERE id = 1');
  const strategy = settingsRows[0]?.strategy || 'round_robin';

  const nextAccount = pickNextAccount(accounts, currentAccount?.id, strategy);
  if (!nextAccount) {
    return res.status(400).json({ message: 'No alternative account available' });
  }

  await performAccountSwitch(nextAccount, `Rotated to ${nextAccount.account_id} (strategy: ${strategy})`);

  const [rows] = await pool.execute('SELECT * FROM accounts WHERE id = ?', [nextAccount.id]);
  res.json(mapAccount(rows[0]));
}));

app.post('/api/actions/pause-all', asyncHandler(async (_req, res) => {
  await pool.execute("UPDATE accounts SET status = 'idle', is_current = FALSE, updated_at = CURRENT_TIMESTAMP");
  await createLog({ level: 'warn', message: 'All accounts paused' });
  res.status(204).end();
}));

app.post('/api/actions/health-check', asyncHandler(async (_req, res) => {
  const [accounts] = await pool.query('SELECT * FROM accounts ORDER BY account_id ASC');
  const results = [];

  for (const account of accounts) {
    let authOk = false;
    let tokenValid = false;
    let tokenExpiresAt = null;
    let authData = null;

    if (account.auth_data) {
      try {
        authData = typeof account.auth_data === 'string' ? JSON.parse(account.auth_data) : account.auth_data;
        authOk = true;
      } catch { /* parse error */ }
    }
    
    if (authData) {
      try {
        const accessToken = authData.tokens?.access_token;
        if (accessToken) {
          const payload = decodeJwtPayload(accessToken);
          if (payload?.exp) {
            tokenExpiresAt = new Date(payload.exp * 1000).toISOString();
            tokenValid = payload.exp * 1000 > Date.now();
          }
        }
      } catch { /* parse error */ }
    }

    if (!authOk || !tokenValid) {
      await pool.execute("UPDATE accounts SET status = 'error', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [account.id]);
      await createLog({
        accountId: account.id,
        level: 'warn',
        message: `[健康检查] ${!authOk ? 'Auth 数据不存在' : 'Token 已过期'}`,
      });
    } else if (account.status === 'error') {
      await pool.execute("UPDATE accounts SET status = 'idle', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [account.id]);
      await createLog({ accountId: account.id, message: '[健康检查] 状态已恢复' });
    }

    results.push({
      id: account.id,
      account_id: account.account_id,
      auth_ok: authOk,
      token_valid: tokenValid,
      token_expires_at: tokenExpiresAt,
    });
  }

  const healthy = results.filter(r => r.auth_ok && r.token_valid).length;
  await createLog({ level: 'info', message: `[健康检查] ${healthy}/${results.length} 个账号健康` });
  res.json({ ok: true, totalAccounts: results.length, healthy, accounts: results });
}));

// 手动重载/重启 OpenClaw
app.post('/api/actions/restart-openclaw', asyncHandler(async (_req, res) => {
  const [activeRows] = await pool.query("SELECT * FROM accounts WHERE is_current = TRUE LIMIT 1");
  if (activeRows.length) {
    const activeAccount = activeRows[0];
    let authData = null;
    if (activeAccount.auth_data) {
      try {
        authData = typeof activeAccount.auth_data === 'string' ? JSON.parse(activeAccount.auth_data) : activeAccount.auth_data;
      } catch { /* ignore */ }
    }
    if (authData) {
      await syncOpenClawAuth(null, authData);
    }
  }

  const result = await reloadOpenClaw();
  await createLog({
    level: result.ok ? 'info' : 'warn',
    message: `[OpenClaw] 手动重载: ${result.ok ? result.method : result.reason}`,
  });
  res.json(result);
}));

// ─────────────────────────────────────────────
// 自动轮换：动态轮询 + 阈值触发切换
// ─────────────────────────────────────────────
let autoCheckTimer = null;
let lastAutoCheck = null; // { checked_at, account_id, primary_used, secondary_used }

/** 根据已用百分比决定下次检测间隔 */
function getCheckInterval(primaryUsed) {
  if (primaryUsed >= 80) return 5 * 60 * 1000;   // 5 分钟
  if (primaryUsed >= 50) return 10 * 60 * 1000;  // 10 分钟
  return 30 * 60 * 1000;                          // 30 分钟
}

async function runAutoCheck() {
  autoCheckTimer = null;
  let nextInterval = 30 * 60 * 1000;

  try {
    // 检查是否开启自动轮换
    const [settingsRows] = await pool.query('SELECT auto_rotation, strategy FROM settings WHERE id = 1');
    if (!settingsRows[0]?.auto_rotation) {
      autoCheckTimer = setTimeout(runAutoCheck, 60 * 1000); // 1分钟后再检查设置
      return;
    }
    const strategy = settingsRows[0].strategy || 'round_robin';

    // 获取当前活跃账号
    const [activeRows] = await pool.query("SELECT * FROM accounts WHERE is_current = TRUE LIMIT 1");
    if (!activeRows.length) {
      autoCheckTimer = setTimeout(runAutoCheck, nextInterval);
      return;
    }
    const account = activeRows[0];

    // 调用 API 获取用量
    const usage = await fetchUsageForAccount(account);
    if (!usage.ok && usage.error !== 'rate_limited') {
      autoCheckTimer = setTimeout(runAutoCheck, 10 * 60 * 1000);
      return;
    }

    const primary_used = usage.primary_used ?? 100;
    const secondary_used = usage.secondary_used ?? 0;
    lastAutoCheck = { checked_at: new Date().toISOString(), account_id: account.account_id, primary_used, secondary_used };
    await createLog({ accountId: account.id, message: `[自动] 用量检测: 5h=${primary_used}% 周=${secondary_used}%` });

    // 5小时用量超过 90% → 自动切换（使用配置的策略）
    if (primary_used >= 90) {
      const [allAccounts] = await pool.query("SELECT * FROM accounts WHERE status != 'error' ORDER BY account_id ASC");
      const next = pickNextAccount(allAccounts, account.id, strategy);

      if (next) {
        await performAccountSwitch(next, `[自动轮换] ${account.account_id} 5h用量=${primary_used}%，已切换至 ${next.account_id} (strategy: ${strategy})`);
        nextInterval = 30 * 60 * 1000; // 切换后重置为 30 分钟
      }
    } else {
      nextInterval = getCheckInterval(primary_used);
    }
  } catch (err) {
    console.error('[自动轮换] 检测出错:', err.message);
    nextInterval = 10 * 60 * 1000;
  }

  autoCheckTimer = setTimeout(runAutoCheck, nextInterval);
}

// 查询自动轮换状态
app.get('/api/auto-check/status', (_req, res) => {
  res.json({ running: autoCheckTimer !== null, last_check: lastAutoCheck });
});

// 读取本地 ~/.codex/sessions/ 获取最近的 Codex 用量数据（5h / 周）
app.get('/api/codex-usage', asyncHandler(async (_req, res) => {
  const sessionsDir = path.join(os.homedir(), '.codex', 'sessions');

  try {
    await fs.access(sessionsDir);
  } catch {
    return res.json({ found: false, reason: 'sessions_dir_not_found' });
  }

  // 倒序扫描最近 7 天，找最新的含 rate_limits 的 token_count 事件
  const now = new Date();
  let latestEvent = null;
  let latestTimestamp = null;

  outer:
  for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
    const d = new Date(now.getTime() - dayOffset * 86400000);
    const year = d.getFullYear().toString();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const dirPath = path.join(sessionsDir, year, month, day);

    try {
      await fs.access(dirPath);
    } catch {
      continue;
    }

    // 按文件名倒序（最新文件优先）
    const entries = await fs.readdir(dirPath);
    const files = entries.filter(f => f.endsWith('.jsonl')).sort().reverse();

    for (const file of files) {
      const filePath = path.join(dirPath, file);
      let content;
      try {
        content = await fs.readFile(filePath, 'utf8');
      } catch {
        continue;
      }
      const lines = content.split('\n').filter(Boolean).reverse();

      for (const line of lines) {
        try {
          const record = JSON.parse(line);
          if (
            record.type === 'event_msg' &&
            record.payload?.type === 'token_count' &&
            record.payload?.rate_limits != null
          ) {
            const ts = new Date(record.timestamp);
            if (!latestTimestamp || ts > latestTimestamp) {
              latestTimestamp = ts;
              latestEvent = record;
            }
            break;
          }
        } catch { /* 跳过无效行 */ }
      }

      if (latestEvent) break outer;
    }
  }

  if (!latestEvent) {
    return res.json({ found: false, reason: 'no_rate_limit_data' });
  }

  const { primary, secondary } = latestEvent.payload.rate_limits;
  const recordedAt = latestEvent.timestamp;
  const recordedAtMs = new Date(recordedAt).getTime();

  const primaryResetsAt = primary?.resets_in_seconds != null
    ? new Date(recordedAtMs + primary.resets_in_seconds * 1000).toISOString()
    : null;
  const secondaryResetsAt = secondary?.resets_in_seconds != null
    ? new Date(recordedAtMs + secondary.resets_in_seconds * 1000).toISOString()
    : null;

  const tokenUsage = latestEvent.payload?.info?.total_token_usage ?? null;

  res.json({
    found: true,
    recorded_at: recordedAt,
    primary: primary ? {
      used_percent: primary.used_percent,
      window_minutes: primary.window_minutes,
      resets_at: primaryResetsAt,
    } : null,
    secondary: secondary ? {
      used_percent: secondary.used_percent,
      window_minutes: secondary.window_minutes,
      resets_at: secondaryResetsAt,
    } : null,
    token_usage: tokenUsage,
  });
}));

// ─── Static files (for production) ───

const distPath = path.join(process.cwd(), 'dist');
if (fsSync.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// ─── Error handler ───

app.use((error, req, res, _next) => {
  const status = error.status || error.statusCode || 500;
  console.error(`[ERROR] ${req.method} ${req.path}:`, error.message);
  if (status === 500) console.error(error.stack);

  // 异步记录到数据库（不阻塞响应）
  createLog({ level: 'error', message: `[${req.method} ${req.path}] ${error.message}` }).catch(() => {});

  if (!res.headersSent) {
    res.status(status).json({ message: error.message || 'Unexpected server error' });
  }
});

// ─────────────────────────────────────────────
// 启动 + 优雅关闭
// ─────────────────────────────────────────────

let server;

async function start() {
  await initDatabase();
  server = app.listen(config.port, () => {
    console.log(`API server listening on http://localhost:${config.port}`);
  });
  // 启动自动轮换检测（延迟 10 秒等数据库就绪）
  setTimeout(runAutoCheck, 10 * 1000);
  // 启动 auth-profiles.json 文件监控
  startAuthFileWatcher();
}

async function shutdown(signal) {
  console.log(`\n[${signal}] 正在关闭服务器...`);
  if (autoCheckTimer) {
    clearTimeout(autoCheckTimer);
    autoCheckTimer = null;
  }
  if (authFileWatcher) {
    authFileWatcher.close();
    authFileWatcher = null;
  }
  if (server) {
    server.close(() => console.log('HTTP 服务器已关闭'));
  }
  try {
    await pool.end();
    console.log('数据库连接池已关闭');
  } catch (err) {
    console.error('关闭数据库连接池出错:', err.message);
  }
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start().catch(async (error) => {
  console.error(error);
  await pool.end();
  process.exit(1);
});
