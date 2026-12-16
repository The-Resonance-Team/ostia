import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export function ScopeSelect({
  id,
  label,
  hideLabel = false,
  value,
  options,
  placeholder = 'Select',
  onChange,
}: {
  id: string;
  label: string;
  /** Keep the label for assistive tech only: use where the option text names the field. */
  hideLabel?: boolean;
  value: string;
  options: readonly { value: string; label: string }[];
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className={hideLabel ? 'min-w-0' : 'min-w-0 space-y-1.5'}>
      <Label htmlFor={id} className={hideLabel ? 'sr-only' : undefined}>
        {label}
      </Label>
      <Select name={id} value={value} onValueChange={onChange} disabled={options.length === 0}>
        <SelectTrigger id={id} className="w-full min-w-0">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
