'use client';

import { toast } from 'sonner';

export function handleServerError(error: unknown) {
  console.error(error);

  let errMsg = 'Something went wrong!';

  if (error && typeof error === 'object' && 'status' in error && Number(error.status) === 204) {
    errMsg = 'Content not found.';
  }

  toast.error(errMsg);
}
