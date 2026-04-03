import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Trash2 } from 'lucide-react';
import { Account, AccountStatus } from '@/types';
import { AccountCard } from './AccountCard';
import { FilterBar } from './FilterBar';
import { AddAccountDialog } from './AddAccountDialog';
import { EditAccountDialog } from './EditAccountDialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n';

interface AccountGridProps {
  accounts: Account[];
  onAction: (action: 'setActive' | 'pause' | 'reset', id: string) => void;
  onRemove: (id: string) => void;
  onAccountAdded: () => void;
  onClearAll: () => void;
  onAccountUpdated: () => void;
  onRefresh: () => Promise<unknown>;
}

export function AccountGrid({ accounts, onAction, onRemove, onAccountAdded, onClearAll, onAccountUpdated, onRefresh }: AccountGridProps) {
  const [filter, setFilter] = useState<AccountStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [lastRefresh, setLastRefresh] = useState(new Date());
  const [clearingAll, setClearingAll] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const { t } = useI18n();

  const activeCount = accounts.filter(a => a.status === 'active').length;

  const filtered = accounts.filter(a => {
    if (filter !== 'all' && a.status !== filter) return false;
    if (search && !a.account_id.toLowerCase().includes(search.toLowerCase()) && !a.email.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const handleSetActive = (id: string) => {
    onAction('setActive', id);
    toast.success(t('toast.accountActive'));
  };

  const handlePause = (id: string) => {
    onAction('pause', id);
    toast.info(t('toast.accountPaused'));
  };

  const handleReset = (id: string) => {
    onAction('reset', id);
    toast.success(t('toast.accountReset'));
  };

  const handleRemove = (id: string) => {
    onRemove(id);
    toast.success(t('toast.accountRemoved'));
  };

  const handleClearAll = async () => {
    if (accounts.length === 0) {
      toast.info(t('toast.noAccountsToClear'));
      return;
    }
    const confirmed = window.confirm(t('toast.confirmClear', { count: accounts.length }));
    if (!confirmed) return;

    setClearingAll(true);
    try {
      await onClearAll();
    } finally {
      setClearingAll(false);
    }
  };

  const handleEdit = (account: Account) => {
    setEditingAccount(account);
    setEditDialogOpen(true);
  };

  const handleAccountUpdated = () => {
    onAccountUpdated();
    setEditDialogOpen(false);
    setEditingAccount(null);
  };

  const handleRefresh = async () => {
    await onRefresh();
    setLastRefresh(new Date());
    toast.info(t('toast.poolRefreshed'));
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
      <FilterBar
        activeCount={activeCount}
        totalCount={accounts.length}
        selectedFilter={filter}
        onFilterChange={setFilter}
        searchQuery={search}
        onSearchChange={setSearch}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onRefresh={handleRefresh}
        lastRefresh={lastRefresh}
        extraActions={
          accounts.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive hover:bg-destructive/10 gap-1.5"
              onClick={handleClearAll}
              disabled={clearingAll}
            >
              <Trash2 className="h-3.5 w-3.5" />
              {clearingAll ? t('filter.clearing') : t('filter.clearAll')}
            </Button>
          ) : null
        }
      />

      <div className={`flex-1 overflow-y-auto p-4 ${
        viewMode === 'grid'
          ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4 auto-rows-max'
          : 'flex flex-col gap-3'
      }`}>
        <AnimatePresence mode="popLayout">
          {filtered.map(account => (
            <AccountCard
              key={account.id}
              account={account}
              onSetActive={handleSetActive}
              onPause={handlePause}
              onReset={handleReset}
              onRemove={handleRemove}
              onEdit={handleEdit}
            />
          ))}
        </AnimatePresence>

        {/* Add Account Card */}
        <AddAccountDialog onAccountAdded={onAccountAdded} />
      </div>
      
      <EditAccountDialog
        account={editingAccount}
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        onAccountUpdated={handleAccountUpdated}
      />
    </div>
  );
}
