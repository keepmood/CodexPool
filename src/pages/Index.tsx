import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AccountGrid } from '@/components/AccountGrid';
import { Header } from '@/components/Header';
import { LeftSidebar } from '@/components/LeftSidebar';
import { RightSidebar } from '@/components/RightSidebar';
import { api } from '@/lib/api';
import {
  clearAccountAuthInfoCache,
  clearAccountListCache,
  clearAccountTokenUsageCache,
  ensureCacheVersion,
  getAccountListCache,
  setAccountListCache,
} from '@/lib/cache';
import { useI18n } from '@/lib/i18n';
import { Account, LogEntry, PoolSettings } from '@/types';

const Index = () => {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [settings, setSettings] = useState<PoolSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const { t } = useI18n();

  const settingsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadAccounts = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh) {
      const cachedAccounts = getAccountListCache();
      if (cachedAccounts) {
        setAccounts(cachedAccounts);
        return cachedAccounts;
      }
    }

    const nextAccounts = await api.listAccounts();
    setAccounts(nextAccounts);
    setAccountListCache(nextAccounts);
    return nextAccounts;
  }, []);

  const refreshAccounts = useCallback(async () => {
    const nextAccounts = await api.listAccounts();
    setAccounts(nextAccounts);
    setAccountListCache(nextAccounts);
    return nextAccounts;
  }, []);

  const refreshDashboard = useCallback(async () => {
    const [nextAccounts, nextLogs, nextSettings] = await Promise.all([
      api.listAccounts(),
      api.listLogs({ limit: 20 }),
      api.getSettings(),
    ]);

    setAccounts(nextAccounts);
    setLogs(nextLogs);
    setSettings(nextSettings);
    setAccountListCache(nextAccounts);

    return { nextAccounts, nextLogs, nextSettings };
  }, []);

  useEffect(() => {
    ensureCacheVersion();

    const bootstrap = async () => {
      try {
        await loadAccounts(false);

        const [nextLogs, nextSettings] = await Promise.all([
          api.listLogs({ limit: 20 }),
          api.getSettings(),
        ]);

        setLogs(nextLogs);
        setSettings(nextSettings);
      } catch (error) {
        console.error('Load dashboard error:', error);
        toast.error((error as Error).message);
      } finally {
        setLoading(false);
      }
    };

    bootstrap();
  }, [loadAccounts]);

  const currentAccount = accounts.find((account) => account.is_current);

  const handleAccountAction = useCallback(async (action: 'setActive' | 'pause' | 'reset', id: string) => {
    try {
      await api.updateAccountAction(id, action);

      if (action === 'setActive') {
        clearAccountTokenUsageCache(id);
      } else if (action === 'reset') {
        clearAccountTokenUsageCache(id);
      } else if (action === 'pause') {
        clearAccountTokenUsageCache(id);
      }

      await refreshAccounts();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }, [refreshAccounts]);

  const handleAccountRemove = useCallback(async (id: string) => {
    try {
      await api.deleteAccount(id);
      clearAccountAuthInfoCache(id);
      clearAccountTokenUsageCache(id);
      await refreshDashboard();
    } catch (error) {
      toast.error((error as Error).message);
    }
  }, [refreshDashboard]);

  const handleAccountAdded = useCallback(async () => {
    await refreshDashboard();
  }, [refreshDashboard]);

  const handleAccountUpdated = useCallback(async () => {
    await refreshDashboard();
  }, [refreshDashboard]);

  const handleClearAll = useCallback(async () => {
    try {
      await api.clearAllAccounts();
      clearAccountListCache();
      clearAccountAuthInfoCache();
      clearAccountTokenUsageCache();
      await refreshDashboard();
      toast.success(t('toast.allCleared'));
    } catch (error) {
      toast.error((error as Error).message);
    }
  }, [refreshDashboard, t]);

  const handleSettingsChange = useCallback((nextSettings: PoolSettings) => {
    setSettings(nextSettings);

    if (settingsTimerRef.current) {
      clearTimeout(settingsTimerRef.current);
    }

    settingsTimerRef.current = setTimeout(async () => {
      try {
        await api.updateSettings(nextSettings);
      } catch (error) {
        toast.error((error as Error).message);
      }
    }, 300);
  }, []);

  useEffect(() => {
    return () => {
      if (settingsTimerRef.current) {
        clearTimeout(settingsTimerRef.current);
      }
    };
  }, []);

  const handleRotateNow = async () => {
    try {
      const account = await api.rotateNow();
      clearAccountTokenUsageCache(account.id);
      await refreshAccounts();
      toast.success(`Rotated to ${account.account_id}`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handlePauseAll = async () => {
    try {
      await api.pauseAll();
      clearAccountTokenUsageCache();
      await refreshDashboard();
      toast.warning('All accounts paused');
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handleHealthCheck = async () => {
    try {
      const result = await api.healthCheck();
      clearAccountTokenUsageCache();
      await refreshDashboard();
      toast.success(`Health check completed for ${result.totalAccounts} accounts`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handleRestartOpenClaw = async () => {
    try {
      const result = await api.restartOpenClaw();
      await refreshDashboard();
      if (result.ok) {
        toast.success(`OpenClaw 已重载 (${result.method})`);
      } else {
        toast.error(`OpenClaw 重载失败: ${result.reason}`);
      }
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  if (loading || !settings) {
    return <div className="h-screen grid place-items-center text-sm text-muted-foreground">{t('loading.dashboard')}</div>;
  }

  return (
    <div className="h-screen flex flex-col">
      <Header
        activeAccount={currentAccount?.account_id || 'None'}
        mode={settings.mode}
        onModeChange={(mode) => handleSettingsChange({ ...settings, mode })}
      />
      <div className="flex-1 flex min-h-0">
        <LeftSidebar currentAccount={currentAccount} accounts={accounts} recentLogs={logs} />
        <AccountGrid
          accounts={accounts}
          onAction={handleAccountAction}
          onRemove={handleAccountRemove}
          onAccountAdded={handleAccountAdded}
          onClearAll={handleClearAll}
          onAccountUpdated={handleAccountUpdated}
          onRefresh={refreshDashboard}
        />
        <RightSidebar
          settings={settings}
          onSettingsChange={handleSettingsChange}
          onRotateNow={handleRotateNow}
          onPauseAll={handlePauseAll}
          onHealthCheck={handleHealthCheck}
          onRestartOpenClaw={handleRestartOpenClaw}
          onRefresh={refreshDashboard}
        />
      </div>
    </div>
  );
};

export default Index;
