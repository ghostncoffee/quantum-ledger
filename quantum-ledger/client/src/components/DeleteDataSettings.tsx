import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { DeleteDataModal } from '@/components/DeleteDataModal';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { localDataApi } from '@/lib/api';

export function DeleteDataSettings() {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['local-data'], queryFn: localDataApi.get, staleTime: 0 });
  // Only the packaged app can close itself to do this.
  if (!data?.canDelete) return null;

  return (
    <Card id="delete-data">
      <CardHeader><CardTitle>Delete all local data</CardTitle></CardHeader>
      <div className="space-y-4">
        <p className="text-sm text-slate-400">
          Remove everything Quantum Ledger keeps on this computer, to start over or before you remove the app.
        </p>
        <Button variant="danger" onClick={() => setOpen(true)}><Trash2 size={15} /> Delete all local data…</Button>
      </div>
      {open && <DeleteDataModal data={data} onClose={() => setOpen(false)} />}
    </Card>
  );
}
