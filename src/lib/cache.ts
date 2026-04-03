import { Account, AccountAuthInfo, AccountTokenUsage } from '@/types';

interface CacheItem<T> {
  data: T;
  timestamp: number;
  version: number;
}

const CACHE_PREFIX = 'codexpool_';
export const CACHE_VERSION = 5;
const VERSION_KEY = `${CACHE_PREFIX}cache_version`;
const ACCOUNT_LIST_KEY = 'accounts:list';

function getCacheKey(key: string): string {
  return `${CACHE_PREFIX}${key}`;
}

function parseCacheItem<T>(raw: string | null): CacheItem<T> | null {
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as CacheItem<T>;
    if (parsed.version !== CACHE_VERSION) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function ensureCacheVersion(): void {
  try {
    if (localStorage.getItem(VERSION_KEY) === String(CACHE_VERSION)) {
      return;
    }

    Object.keys(localStorage).forEach((key) => {
      if (key.startsWith(CACHE_PREFIX)) {
        localStorage.removeItem(key);
      }
    });
    localStorage.setItem(VERSION_KEY, String(CACHE_VERSION));
  } catch {
    // ignore
  }
}

export function getCacheEntry<T>(key: string): CacheItem<T> | null {
  try {
    return parseCacheItem<T>(localStorage.getItem(getCacheKey(key)));
  } catch {
    return null;
  }
}

export function getCache<T>(key: string): T | null {
  return getCacheEntry<T>(key)?.data ?? null;
}

export function setCache<T>(key: string, data: T): void {
  try {
    const item: CacheItem<T> = {
      data,
      timestamp: Date.now(),
      version: CACHE_VERSION,
    };
    localStorage.setItem(getCacheKey(key), JSON.stringify(item));
  } catch {
    // localStorage may be unavailable or full
  }
}

export function clearCache(key?: string): void {
  try {
    if (key) {
      localStorage.removeItem(getCacheKey(key));
      return;
    }

    Object.keys(localStorage).forEach((entryKey) => {
      if (entryKey.startsWith(CACHE_PREFIX)) {
        localStorage.removeItem(entryKey);
      }
    });
  } catch {
    // ignore
  }
}

function accountAuthInfoKey(accountId: string): string {
  return `accounts:auth-info:${accountId}`;
}

function accountTokenUsageKey(accountId: string): string {
  return `accounts:token-usage:${accountId}`;
}

export function getAccountListCache(): Account[] | null {
  return getCache<Account[]>(ACCOUNT_LIST_KEY);
}

export function setAccountListCache(accounts: Account[]): void {
  setCache(ACCOUNT_LIST_KEY, accounts);
}

export function clearAccountListCache(): void {
  clearCache(ACCOUNT_LIST_KEY);
}

export function getAccountAuthInfoCache(accountId: string): AccountAuthInfo | null {
  return getCache<AccountAuthInfo>(accountAuthInfoKey(accountId));
}

export function setAccountAuthInfoCache(accountId: string, data: AccountAuthInfo): void {
  setCache(accountAuthInfoKey(accountId), data);
}

export function clearAccountAuthInfoCache(accountId?: string): void {
  if (accountId) {
    clearCache(accountAuthInfoKey(accountId));
    return;
  }

  try {
    Object.keys(localStorage).forEach((key) => {
      if (key.startsWith(getCacheKey('accounts:auth-info:'))) {
        localStorage.removeItem(key);
      }
    });
  } catch {
    // ignore
  }
}

export function getAccountTokenUsageCache(accountId: string): AccountTokenUsage | null {
  return getCache<AccountTokenUsage>(accountTokenUsageKey(accountId));
}

export function setAccountTokenUsageCache(accountId: string, data: AccountTokenUsage): void {
  setCache(accountTokenUsageKey(accountId), data);
}

export function clearAccountTokenUsageCache(accountId?: string): void {
  if (accountId) {
    clearCache(accountTokenUsageKey(accountId));
    return;
  }

  try {
    Object.keys(localStorage).forEach((key) => {
      if (key.startsWith(getCacheKey('accounts:token-usage:'))) {
        localStorage.removeItem(key);
      }
    });
  } catch {
    // ignore
  }
}
