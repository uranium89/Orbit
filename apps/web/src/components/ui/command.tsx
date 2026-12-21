import { Search } from 'lucide-react';
import type * as React from 'react';

import { cn } from '../../lib/utils.ts';
import { Dialog, DialogContent, DialogTitle } from './dialog.tsx';

/**
 * Command palette primitives: a dialog shell plus the WAI-ARIA combobox/listbox
 * parts. Focus stays in the input and the active option is expressed with
 * `aria-activedescendant`, so arrow keys never move focus out of the field.
 */
function CommandDialog({
  open,
  onOpenChange,
  label,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className={cn('top-[12%] max-w-xl translate-y-0 gap-0 overflow-hidden p-0', className)}>
        <DialogTitle className="sr-only">{label}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function CommandInput({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3.5">
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <input
        data-slot="command-input"
        autoComplete="off"
        className={cn(
          'flex h-11 w-full bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        {...props}
      />
    </div>
  );
}

function CommandList({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="command-list" className={cn('max-h-[min(60vh,24rem)] overflow-x-hidden overflow-y-auto p-1.5', className)} {...props} />;
}

function CommandGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return <div role="group" data-slot="command-group" className={cn('overflow-hidden py-1', className)} {...props} />;
}

function CommandGroupLabel({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="command-group-label" className={cn('px-2 py-1.5 text-xs font-medium text-muted-foreground', className)} {...props} />;
}

function CommandItem({ className, selected, ...props }: React.ComponentProps<'div'> & { selected?: boolean }) {
  return (
    <div
      data-slot="command-item"
      data-selected={selected}
      className={cn(
        'relative flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm outline-none select-none data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground',
        className,
      )}
      {...props}
    />
  );
}

function CommandEmpty({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="command-empty" className={cn('py-6 text-center text-sm text-muted-foreground', className)} {...props} />;
}

function CommandFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="command-footer"
      className={cn('flex flex-wrap items-center justify-between gap-2 border-t border-border px-3.5 py-2 text-xs text-muted-foreground', className)}
      {...props}
    />
  );
}

function Kbd({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn('rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[0.7rem] font-medium text-muted-foreground', className)}
      {...props}
    />
  );
}

export { CommandDialog, CommandEmpty, CommandFooter, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList, Kbd };
