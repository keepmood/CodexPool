import { useState, useRef } from 'react';
import { Plus, Upload, FileText } from 'lucide-react';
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

interface AddAccountDialogProps {
  onAccountAdded: (account?: Account) => void;
}

const AUTH_TYPE_LABELS: Record<AccountType, string> = {
  team: 'Team',
  plus: 'Plus',
  free: 'Free',
};

export function AddAccountDialog({ onAccountAdded }: AddAccountDialogProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [authFileName, setAuthFileName] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    account_id: '',
    email: '',
    auth_type: 'plus' as AccountType,
    auth_data: null as Record<string, unknown> | null,
  });
  const [errors, setErrors] = useState<Partial<typeof form> & { auth_data?: string }>({});
  const { t } = useI18n();

  const validate = () => {
    const next: Partial<typeof form> & { auth_data?: string } = {};
    if (!form.account_id.trim()) next.account_id = t('addAccount.nameRequired');
    if (!form.email.trim()) next.email = t('addAccount.emailRequired');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) next.email = t('addAccount.emailInvalid');
    if (!form.auth_data) next.auth_data = t('addAccount.authFileRequired') || '请上传认证文件';
    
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
      
      if (!form.account_id && data.tokens?.access_token) {
        try {
          const payload = JSON.parse(atob(data.tokens.access_token.split('.')[1]));
          const email = payload['https://api.openai.com/profile']?.email;
          if (email) {
            setForm(f => ({ ...f, email }));
          }
        } catch { /* ignore */ }
      }
      
      setErrors(prev => ({ ...prev, auth_data: undefined }));
    } catch {
      toast.error('无效的 JSON 文件');
      setAuthFileName('');
      setForm(f => ({ ...f, auth_data: null }));
    }
  };

  const handleSubmit = async () => {
    if (!validate()) return;
    setLoading(true);
    try {
      const payload = {
        account_id: form.account_id,
        email: form.email,
        auth_type: form.auth_type,
        auth_data: form.auth_data,
      };
      
      const account = await api.createAccount(payload);
      const authInfo = await api.getAccountAuthInfo(account.id).catch(() => null);
      if (authInfo) {
        setAccountAuthInfoCache(account.id, authInfo);
      }
      onAccountAdded(account);
      toast.success(t('addAccount.success', { name: form.account_id }));
      setOpen(false);
      resetForm();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const resetForm = () => {
    setForm({ account_id: '', email: '', auth_type: 'plus', auth_data: null });
    setErrors({});
    setAuthFileName('');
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

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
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

            {/* Auth File Upload */}
            <div className="space-y-1.5">
              <Label>认证文件 <span className="text-destructive">*</span></Label>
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
                    <span className="text-xs">点击上传 auth.json 文件</span>
                  </div>
                )}
              </div>
              {errors.auth_data && <p className="text-xs text-destructive">{errors.auth_data}</p>}
              <p className="text-xs text-muted-foreground">
                上传 ~/.codex/auth.json 文件，token 将安全存储在数据库中
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => { setOpen(false); resetForm(); }} disabled={loading}>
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
