import { Button } from './ui';
import { Sheet } from './Sheet';
import { useCompleteMissing } from '../hooks/useCompleteMissing';

type Api = ReturnType<typeof useCompleteMissing>;

export function CompleteSheet({ open, onOpenChange, c }: { open: boolean; onOpenChange(o: boolean): void; c: Api }) {
  const { phase, pending, progress, summary, stopped } = c;
  const close = (o: boolean) => {
    if (!o) { c.halt(); c.reset(); }
    onOpenChange(o);
  };
  return (
    <Sheet open={open} onOpenChange={close} title="Complete missing data">
      <div className="flex flex-col gap-3 pt-2">
        {phase === 'idle' && (
          <>
            <p className="text-muted">{pending > 0 ? `${pending} ${pending === 1 ? 'book is' : 'books are'} missing data or a cover. I look them up one at a time, without touching what you have already filled in.` : 'No book is missing data or a cover.'}</p>
            <Button disabled={pending === 0} onClick={() => void c.start()}>Start</Button>
          </>
        )}
        {phase === 'running' && (
          <>
            <p role="status" className="font-semibold text-title">{progress.done} of {progress.total}</p>
            <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="h-2 overflow-hidden rounded-full bg-lilac-soft">
              <div className="h-full bg-title" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
            </div>
            <Button variant="danger" onClick={c.halt}>Stop</Button>
          </>
        )}
        {phase === 'done' && (
          <>
            <p role="status" className="font-semibold text-title">{stopped ? `Stopped after ${progress.done} of ${progress.total}` : `Done: ${progress.total} ${progress.total === 1 ? 'book processed' : 'books processed'}`}</p>
            <ul className="m-0 list-none p-0 text-ink">
              <li>Completed: {summary.completed}</li>
              <li>Still incomplete: {summary.incomplete}</li>
              <li>Source not reached: {summary.unreached}</li>
            </ul>
            {summary.unreached > 0 && <p className="text-sm text-muted">For the books whose source did not answer, try again later.</p>}
            <Button variant="ghost" onClick={() => close(false)}>Close</Button>
          </>
        )}
      </div>
    </Sheet>
  );
}
