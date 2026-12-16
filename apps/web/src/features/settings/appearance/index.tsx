'use client';

import { ContentSection } from '../components/content-section';
import { AppearanceForm } from './appearance-form';

export function SettingsAppearance() {
  return (
    <ContentSection title="Appearance" desc="Set a theme and typeface for this browser.">
      <AppearanceForm />
    </ContentSection>
  );
}
