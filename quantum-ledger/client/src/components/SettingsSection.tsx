import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

interface SettingsSectionProps {
  title: string;
  description: string;
  /** For optional features. The fields only show while it is ticked. */
  toggle?: { label: string; checked: boolean; onChange: (checked: boolean) => void };
  children: React.ReactNode;
  onSave: () => void;
  saving: boolean;
  savingLabel?: string;
  changed: boolean;
  saved: boolean;
  error?: string | null;
  /** Shown next to the Save button when there is no error to show. */
  status?: React.ReactNode;
}

/** One card on the Settings page. Each section keeps and saves its own values. */
export function SettingsSection({
  title, description, toggle, children, onSave, saving, savingLabel = 'Saving…', changed, saved, error, status,
}: SettingsSectionProps) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); onSave(); }}>
        <p className="text-sm text-slate-400">{description}</p>
        {toggle && (
          <label className="flex w-fit cursor-pointer select-none items-center gap-2 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={toggle.checked}
              onChange={e => toggle.onChange(e.target.checked)}
              className="h-3.5 w-3.5 cursor-pointer"
            />
            {toggle.label}
          </label>
        )}
        {(!toggle || toggle.checked) && children}
        <div className="flex items-center gap-3 text-sm">
          <Button type="submit" className="shrink-0" disabled={saving || !changed}>{saving ? savingLabel : 'Save'}</Button>
          {error
            ? <span role="alert" className="text-red-400">{error}</span>
            : saved && !changed
              ? <span role="status" className="text-emerald-400">Saved.{status && <> {status}</>}</span>
              : status && <span className="text-slate-400">{status}</span>}
        </div>
      </form>
    </Card>
  );
}
