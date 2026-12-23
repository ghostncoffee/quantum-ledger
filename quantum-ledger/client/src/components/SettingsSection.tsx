import { Badge } from '@/components/ui/Badge';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';

interface SettingsSectionProps {
  /** For links to this section, such as /settings#org-sync. */
  id?: string;
  title: string;
  /** Shown next to the title, for optional features: whether it is on now, not what is ticked. */
  isOn?: boolean;
  description: string;
  /** For optional features. The fields only show while it is ticked. */
  toggle?: { label: string; checked: boolean; onChange: (checked: boolean) => void };
  children: React.ReactNode;
  onSave: () => void;
  saving: boolean;
  saveLabel?: string;
  savingLabel?: string;
  changed: boolean;
  saved: boolean;
  error?: string | null;
  /** Shown next to the Save button when there is no error to show. */
  status?: React.ReactNode;
  /** Shown below the form, whether or not the toggle is ticked. */
  footer?: React.ReactNode;
}

/** One card on the Settings page. Each section keeps and saves its own values. */
export function SettingsSection({
  id, title, isOn, description, toggle, children, onSave, saving, saveLabel = 'Save', savingLabel = 'Saving…', changed, saved, error, status, footer,
}: SettingsSectionProps) {
  return (
    <Card id={id}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {isOn !== undefined && <Badge label={isOn ? 'on' : 'off'} />}
      </CardHeader>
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
          <Button type="submit" className="shrink-0" disabled={saving || !changed}>{saving ? savingLabel : saveLabel}</Button>
          {error
            ? <span role="alert" className="text-red-400">{error}</span>
            : saved && !changed
              ? <span role="status" className="text-emerald-400">Saved.{status && <> {status}</>}</span>
              : status && <span className="text-slate-400">{status}</span>}
        </div>
      </form>
      {footer && <div className="mt-5 border-t border-[#1e2d4f] pt-4">{footer}</div>}
    </Card>
  );
}
