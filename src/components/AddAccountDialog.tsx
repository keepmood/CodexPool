import { useState } from 'react';
import { Plus, FolderOpen, Info } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Account, AccountType } from '@/types';
import { api } from '@/lib/api';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n';

interface AddAccountDialogProps {
  onAccountAdded: (account?: Account) => void;
}

const AUTH_TYPE_LABELS: Record<AccountType, string> = {
  team: 'Team',
  plus: 'Plus',
  free: 'Free',
};

const DEFAULT_AUTH_PATH = '~/.codex/auth/';

export function AddAccountDialog({ onAccountAdded }: AddAccountDialogProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    account_id: '',
    email: '',
    auth_type: 'plus' as AccountType,
    auth_file_path: '',
  });
  const [errors, setErrors] = useState<Partial<typeof form>>({});
  const { t } = useI18n();

  const validate = () => {
    const next: Partial<typeof form> = {};
    if (!form.account_id.trim()) next.account_id = t('addAccount.nameRequired');
    if (!form.email.trim()) next.email = t('addAccount.emailRequired');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) next.email = t('addAccount.emailInvalid');
    if (!form.auth_file_path.trim()) next.auth_file_path = t('addAccount.authPathRequired');
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async () => {
    if (!validate()) return;
    setLoading(true);
    try {
      const account = await api.createAccount(form);
      onAccountAdded(account);
      toast.success(t('addAccount.success', { name: form.account_id }));
      setOpen(false);
      setForm({ account_id: '', email: '', auth_type: 'plus', auth_file_path: '' });
      setErrors({});
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleAuthPathSuggest = () => {
    if (form.account_id) {
      setForm(f => ({
        ...f,
        auth_file_path: `${DEFAULT_AUTH_PATH}${f.account_id.toLowerCase().replace(/[^a-z0-9]/g, '_')}.json`,
      }));
    } else {
      toast.info(t('addAccount.nameRequired'));
    }
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="min-h-[220px] rounded-xl border-2 border-dashed border-border/50 flex flex-col items-center justify-center gap-2 text-muted-foreground hover:text-foreground hover:border-primary/40 hover:bg-primary/5 transition-all"
      >
        <Plus className="h-8 w-8" />
        <span className="text-xs font-medium">{t('card.addAccount')}</span>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{t('addAccount.title')}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Account ID */}
            <div className="space-y-1.5">
              <Label htmlFor="account_id">{t('addAccount.name')} <span className="text-destructive">*</span></Label>
              <Input
                id="account_id"
                placeholder={t('addAccount.namePlaceholder')}
                value={form.account_id}
                onChange={e => setForm(f => ({ ...f, account_id: e.target.value }))}
              />
              {errors.account_id && <p className="text-xs text-destructive">{errors.account_id}</p>}
            </div>

            {/* Email */}
            <div className="space-y-1.5">
              <Label htmlFor="email">{t('addAccount.email')} <span className="text-destructive">*</span></Label>
              <Input
                id="email"
                type="email"
                placeholder="example@gmail.com"
                value={form.email}
                onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
              />
              {errors.email && <p className="text-xs text-destructive">{errors.email}</p>}
            </div>

            {/* Auth Type */}
            <div className="space-y-1.5">
              <Label>{t('addAccount.type')} <span className="text-destructive">*</span></Label>
              <Select
                value={form.auth_type}
                onValueChange={val => setForm(f => ({ ...f, auth_type: val as AccountType }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(AUTH_TYPE_LABELS) as AccountType[]).map(typ => (
                    <SelectItem key={typ} value={typ}>{AUTH_TYPE_LABELS[typ]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Auth File Path */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="auth_file_path">{t('addAccount.authPath')} <span className="text-destructive">*</span></Label>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                  </TooltipTrigger>
                  <TooltipContent className="max-w-[260px] text-xs">
                    {t('addAccount.authHint')}
                  </TooltipContent>
                </Tooltip>
              </div>
              <div className="flex gap-2">
                <Input
                  id="auth_file_path"
                  placeholder="~/.codex/auth/myaccount1.json"
                  value={form.auth_file_path}
                  onChange={e => setForm(f => ({ ...f, auth_file_path: e.target.value }))}
                  className="flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={handleAuthPathSuggest}
                >
                  <FolderOpen className="h-4 w-4" />
                </Button>
              </div>
              {errors.auth_file_path && <p className="text-xs text-destructive">{errors.auth_file_path}</p>}
              <p className="text-xs text-muted-foreground">
                {t('addAccount.authHint')}
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={loading}>
              {t('addAccount.cancel')}
            </Button>
            <Button onClick={handleSubmit} disabled={loading}>
              {loading ? t('addAccount.submitting') : t('addAccount.submit')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
