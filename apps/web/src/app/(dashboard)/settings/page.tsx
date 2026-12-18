import { SettingsBeta } from '@/features/settings/beta';
import { SettingsControl } from '@/features/settings/control';

export default function SettingsPage() {
  return (
    <div className="space-y-8">
      <SettingsControl />
      <SettingsBeta />
    </div>
  );
}
