import { tz } from '@date-fns/tz';
import { format, isValid, parseISO } from 'date-fns';

const workspaceTime = tz('Asia/Ho_Chi_Minh');

export function connectionTime(value: string) {
  const date = parseISO(value);
  return isValid(date) ? format(date, 'yyyy-MM-dd HH:mm:ss', { in: workspaceTime }) : value;
}
