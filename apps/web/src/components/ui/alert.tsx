import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';

import { cn } from '../../lib/utils.ts';

const alertVariants = cva('relative grid w-full min-w-0 gap-1 rounded-lg border px-4 py-3 text-sm has-[>svg]:grid-cols-[1rem_1fr] has-[>svg]:gap-x-3', {
  variants: {
    variant: {
      info: 'border-violet-200/70 bg-violet-50/60 text-violet-950 [&>svg]:text-violet-700 dark:border-violet-500/25 dark:bg-violet-950/35 dark:text-violet-100 dark:[&>svg]:text-violet-300',
      warning:
        'border-amber-200/80 bg-amber-50/70 text-amber-950 [&>svg]:text-amber-700 dark:border-amber-500/25 dark:bg-amber-950/30 dark:text-amber-100 dark:[&>svg]:text-amber-300',
      error:
        'border-rose-200/80 bg-rose-50/70 text-rose-950 [&>svg]:text-rose-700 dark:border-rose-500/25 dark:bg-rose-950/30 dark:text-rose-100 dark:[&>svg]:text-rose-300',
      success:
        'border-emerald-200/80 bg-emerald-50/70 text-emerald-950 [&>svg]:text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-950/30 dark:text-emerald-100 dark:[&>svg]:text-emerald-300',
    },
  },
  defaultVariants: { variant: 'info' },
});

export type AlertProps = React.ComponentProps<'div'> & VariantProps<typeof alertVariants>;

function Alert({ className, variant, ...props }: AlertProps) {
  return <div data-slot="alert" role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-title" className={cn('col-start-2 font-medium tracking-tight', className)} {...props} />;
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="alert-description" className={cn('col-start-2 text-sm text-current/80', className)} {...props} />;
}

export { Alert, AlertDescription, AlertTitle };
