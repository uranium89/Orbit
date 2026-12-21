import type { UserDto } from '@orbit/contracts';
import { Factory, LockKeyhole, Mail } from 'lucide-react';
import { useState, type FormEvent } from 'react';

import { api, errorMessage } from '../api';
import { navigate } from '../router';
import { ThemeMenu } from '../components/ThemeMenu.tsx';
import { Alert, AlertTitle } from '../components/ui/alert.tsx';
import { Button } from '../components/ui/button.tsx';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card.tsx';
import { Input } from '../components/ui/input.tsx';
import { Label } from '../components/ui/label.tsx';

export function LoginPage({ onLogin }: { onLogin: (user: UserDto) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email') ?? '').trim();
    const password = String(form.get('password') ?? '');
    if (!email) return setError('Enter your email.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError('Enter a valid email address.');
    if (!password) return setError('Enter your password.');

    setPending(true);
    setError(null);
    try {
      const { user } = await api.login(email, password);
      navigate('/projects');
      onLogin(user);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="relative grid min-h-dvh place-items-center bg-background px-4 py-10">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_45%_at_50%_0%,color-mix(in_oklch,var(--brand)_12%,transparent),transparent)]"
      />
      <div className="relative w-full max-w-[430px]">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-brand text-sm font-bold text-brand-foreground shadow-sm">
              O
            </span>
            <div>
              <p className="text-sm font-semibold leading-tight">Orbit</p>
              <p className="text-xs text-muted-foreground">Software factory</p>
            </div>
          </div>
          <ThemeMenu />
        </div>

        <Card className="shadow-lg">
          <CardHeader className="gap-1.5">
            <div className="mb-2 grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
              <Factory aria-hidden className="size-5" />
            </div>
            <CardTitle>
              <h1 className="text-2xl font-semibold tracking-tight">Sign in to the factory</h1>
            </CardTitle>
            <CardDescription>Stories in, reviewed changes out. Nothing merges without a human approval.</CardDescription>
          </CardHeader>
          <CardContent className="pt-1">
            <form onSubmit={(event) => void submit(event)} className="grid grid-cols-1 gap-4" noValidate>
              <div className="grid gap-1.5">
                <Label htmlFor="email">Email</Label>
                <div className="relative">
                  <Mail aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input id="email" name="email" type="email" autoComplete="username" maxLength={320} className="pl-9" placeholder="you@example.com" />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <LockKeyhole aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input id="password" name="password" type="password" autoComplete="current-password" maxLength={1024} className="pl-9" />
                </div>
              </div>
              {error && (
                <Alert variant="error">
                  <AlertTitle>{error}</AlertTitle>
                </Alert>
              )}
              <Button type="submit" className="w-full" disabled={pending}>
                {pending ? 'Signing in…' : 'Sign in'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <p className="mt-4 text-center text-xs text-muted-foreground">Local-first. Your repository stays on your infrastructure.</p>
      </div>
    </div>
  );
}
