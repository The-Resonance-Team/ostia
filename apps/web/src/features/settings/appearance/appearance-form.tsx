'use client';

import { useState } from 'react';
import { Check, Laptop, Moon, Sun, Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { fonts } from '@/config/fonts';
import { useFont } from '@/context/font-provider';
import { useTheme } from '@/context/theme-provider';
import { useHydrated } from '@/hooks/use-hydrated';
import { cn } from '@/lib/utils';

const themeOptions = [
  { value: 'system', label: 'System', description: 'Follow this device', icon: Laptop },
  { value: 'light', label: 'Light', description: 'Always light', icon: Sun },
  { value: 'dark', label: 'Dark', description: 'Always dark', icon: Moon },
] as const;

type Theme = (typeof themeOptions)[number]['value'];
type Font = (typeof fonts)[number];

const fontLabels: Record<Font, string> = {
  inter: 'Inter',
  manrope: 'Manrope',
  system: 'System font',
};

export function AppearanceForm() {
  const { font, setFont } = useFont();
  const { theme, setTheme } = useTheme();
  const [draftTheme, setDraftTheme] = useState<Theme | null>(null);
  const [draftFont, setDraftFont] = useState<Font | null>(null);
  const [saved, setSaved] = useState(false);
  const hydrated = useHydrated();
  const currentTheme = hydrated ? theme : 'system';
  const currentFont = hydrated ? font : fonts[0];
  const selectedTheme = draftTheme ?? currentTheme;
  const selectedFont = draftFont ?? currentFont;
  const changed = hydrated && (selectedTheme !== theme || selectedFont !== font);

  return (
    <form
      className="max-w-4xl space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!changed) return;
        setTheme(selectedTheme);
        setFont(selectedFont);
        setDraftTheme(null);
        setDraftFont(null);
        setSaved(true);
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle aria-level={3} id="theme-label">
            Theme
          </CardTitle>
          <CardDescription>Choose how the dashboard looks on this device.</CardDescription>
        </CardHeader>
        <CardContent>
          <RadioGroup
            aria-labelledby="theme-label"
            value={selectedTheme}
            onValueChange={(value) => {
              setDraftTheme(value as Theme);
              setSaved(false);
            }}
            className="grid gap-2.5 sm:grid-cols-3"
          >
            {themeOptions.map(({ value, label, description, icon: Icon }) => (
              <label
                key={value}
                className={cn(
                  'group hover:bg-muted/45 focus-within:ring-ring relative flex cursor-pointer flex-col gap-2.5 rounded-lg border p-2 focus-within:ring-2 ',
                  selectedTheme === value && 'border-primary/70 bg-accent/35',
                )}
              >
                <RadioGroupItem value={value} className="sr-only" />
                <div
                  aria-hidden
                  className="relative h-14 overflow-hidden rounded-md border sm:h-20"
                >
                  <ThemePreview dark={value === 'dark'} />
                  {value === 'system' && (
                    <div className="absolute inset-0 [clip-path:inset(0_0_0_50%)]">
                      <ThemePreview dark />
                    </div>
                  )}
                </div>
                <div className="flex items-start gap-2 px-1 pb-1">
                  <Icon className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="text-muted-foreground block text-xs">{description}</span>
                  </span>
                  {selectedTheme === value && (
                    <Check className="text-primary size-4 shrink-0" aria-hidden />
                  )}
                </div>
              </label>
            ))}
          </RadioGroup>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle aria-level={3} className="flex items-center gap-2">
            <Type className="text-primary size-4" /> Typography
          </CardTitle>
          <CardDescription>Set the dashboard typeface.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label htmlFor="appearance-font">Font</Label>
          <select
            id="appearance-font"
            value={selectedFont}
            onChange={(event) => {
              setDraftFont(event.target.value as Font);
              setSaved(false);
            }}
            className="bg-background focus-visible:ring-ring block h-9 w-full max-w-xs rounded-md border px-3 text-sm focus-visible:ring-2 focus-visible:outline-none"
          >
            {fonts.map((name) => (
              <option key={name} value={name}>
                {fontLabels[name]}
              </option>
            ))}
          </select>
        </CardContent>
      </Card>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!changed}>
          Update preferences
        </Button>
        {saved && (
          <p role="status" className="text-muted-foreground flex items-center gap-1.5 text-sm">
            <Check className="text-primary size-4" /> Preferences saved
          </p>
        )}
      </div>
    </form>
  );
}

function ThemePreview({ dark }: { dark: boolean }) {
  return (
    <div
      className={cn(
        'flex h-full w-full items-stretch',
        dark ? 'bg-preview-dark' : 'bg-preview-light',
      )}
    >
      <div
        className={cn(
          'w-1/4 space-y-1.5 border-e p-2',
          dark
            ? 'border-preview-dark-border bg-preview-dark-sidebar'
            : 'border-preview-light-border bg-preview-light-sidebar',
        )}
      >
        <div className="h-2 w-2 rounded-sm bg-preview-accent" />
        <div
          className={cn(
            'h-1 w-full rounded-full',
            dark ? 'bg-preview-dark-line' : 'bg-preview-light-line',
          )}
        />
        <div
          className={cn(
            'h-1 w-3/4 rounded-full',
            dark ? 'bg-preview-dark-line/75' : 'bg-preview-light-line/65',
          )}
        />
      </div>
      <div className="flex-1 space-y-2 p-2.5 sm:p-3">
        <div
          className={cn(
            'h-1.5 w-1/3 rounded-full',
            dark ? 'bg-preview-dark-text' : 'bg-preview-light-text',
          )}
        />
        <div className="flex h-3/5 gap-1.5">
          <div
            className={cn(
              'w-3/5 rounded-sm border',
              dark
                ? 'border-preview-dark-border bg-preview-dark-panel'
                : 'border-preview-light-border bg-white',
            )}
          />
          <div
            className={cn(
              'flex-1 rounded-sm border',
              dark
                ? 'border-preview-dark-border bg-preview-dark-panel'
                : 'border-preview-light-border bg-white',
            )}
          />
        </div>
      </div>
    </div>
  );
}
