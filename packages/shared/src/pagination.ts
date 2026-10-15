/** Server-side pagination contract. Every list endpoint takes `page` (1-based) and `pageSize`, and returns `Page<T>`. */
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
/** Highest `page` a list accepts; keeps `skip` far below the database integer limit. */
export const MAX_PAGE = 10_000;

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
