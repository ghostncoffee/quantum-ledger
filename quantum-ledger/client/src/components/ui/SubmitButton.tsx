import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './Button';

type Props = Omit<React.ComponentProps<typeof Button>, 'type' | 'onClick'> & {
  /** What stops the form from being sent, usually from formProblem(). Null when it can be sent. */
  problem: string | null;
  onSubmit: () => void;
};

/** Sends a form that isn't a <form>. When something is missing, it says what instead of doing nothing. */
export function SubmitButton({ problem, onSubmit, className, ...rest }: Props) {
  const [refused, setRefused] = useState(false);
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1', className)}>
      <Button
        {...rest}
        type="button"
        onClick={() => {
          setRefused(problem !== null);
          if (problem === null) onSubmit();
        }}
      />
      {refused && problem && <span role="alert" className="text-sm text-red-400">{problem}</span>}
    </div>
  );
}
