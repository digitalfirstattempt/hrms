import type { UseMutationResult } from "@tanstack/react-query";

/**
 * Runs a write whose own success hides the control that started it (T-2507): a form shown only while a record is a draft, an
 * archive button. TanStack Query drops the callbacks given to `mutate` once that component is gone, so the person would get no
 * confirmation. These callbacks always run. The error still shows through `mutation.error`.
 */
export function mutateThen<TData, TError, TVariables, TContext>(
  mutation: Pick<UseMutationResult<TData, TError, TVariables, TContext>, "mutateAsync">,
  variables: TVariables,
  { onSuccess, onError }: { onSuccess: (data: TData) => void; onError?: (error: TError) => void },
): Promise<void> {
  return mutation.mutateAsync(variables).then(onSuccess, (error: TError) => onError?.(error));
}
