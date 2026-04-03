import { useState, useRef, useEffect } from 'react';
import { Pencil, Upload, FileText } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Account, AccountType } from '@/types';
import { api } from '@/lib/api';
import { setAccountAuthInfoCache } from '@/lib/cache';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n';

interface EditAccountDialogProps {
  account: Account | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAccountUpdated: (account: Account) => void;
}

const AUTH_TYPE_LABELS: Record<AccountType, string> = {
  team: 'Team',
  plus: 'Plus',
  free: 'Free',
};

export function EditAccountDialog({ account, open, onOpenChange, onAccountUpdated }: EditAccountDialogProps) {
  const [loading, setLoading] = useState(false);
  const [authFileName, setAuthFileName] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    account_id: '',
    email: '',
    auth_type: 'plus' as AccountType,
    auth_data: null as Record<string, unknown> | null,
  });
  const [errors, setErrors] = useState<Partial<typeof form>>({});
  const { t } = useI18n();

  useEffect(() => {
    if (account) {
      setForm({
        account_id: account.account_id,
        email: account.email,
        auth_type: account.auth_type,
        auth_data: null,
      });
      setAuthFileName('');
    }
  }, [account]);

  const validate = () => {
    const next: Partial<typeof form> = {};
    if (!form.account_id.trim()) next.account_id = t('addAccount.nameRequired');
    if (!form.email.trim()) next.email = t('addAccount.emailRequired');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) next.email = t('addAccount.emailInvalid');
    
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    setAuthFileName(file.name);
    
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      setForm(f => ({ ...f, auth_data: data }));
      
      if (data.tokens?.access_token) {
        try {
          const payload = JSON.parse(atob(data.tokens.access_token.split('.')[1]));
          const email = payload['https://api.openai.com/profile']?.email;
          if (email) {
            setForm(f => ({ ...f, email }));
          }
        } catch { /* ignore */ }
      }
    } catch {
      toast.error('无效的 JSON 文件');
      setAuthFileName('');
      setForm(f => ({ ...f, auth_data: null }));
    }
  };

  const handleSubmit = async () => {
    if (!validate() || !account) return;
    setLoading(true);
    try {
      const shouldRefreshAuthInfo = Boolean(form.auth_data);
      const payload: Record<string, unknown> = {
        account_id: form.account_id,
        email: form.email,
        auth_type: form.auth_type,
      };
      
      if (form.auth_data) {
        payload.auth_data = form.auth_data;
      }
      
      const updatedAccount = await api.updateAccount(account.id, payload);
      if (shouldRefreshAuthInfo) {
        const authInfo = await api.getAccountAuthInfo(updatedAccount.id).catch(() => null);
        if (authInfo) {
          setAccountAuthInfoCache(updatedAccount.id, authInfo);
        }
      }
      onAccountUpdated(updatedAccount);
      toast.success('账号更新成功');
      onOpenChange(false);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>编辑账号</DialogTitle>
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

          {/* Auth File Upload */}
          <div className="space-y-1.5">
            <Label>认证文件</Label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json"
              onChange={handleFileChange}
              className="hidden"
            />
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-border rounded-lg p-4 text-center cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-colors"
            >
              {authFileName ? (
                <div className="flex items-center justify-center gap-2 text-sm">
                  <FileText className="h-4 w-4 text-primary" />
                  <span>{authFileName}</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1 text-muted-foreground">
                  <Upload className="h-6 w-6" />
                  <span className="text-xs">点击上传新的 auth.json 文件（可选）</span>
                </div>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              上传新文件将更新存储的 token
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>
            {t('addAccount.cancel')}
          </Button>
          <Button onClick={handleSubmit} disabled={loading}>
            {loading ? '保存中...' : '保存'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
