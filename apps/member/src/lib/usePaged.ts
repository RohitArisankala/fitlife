import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@gym/ui';

interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pages: number;
}

/**
 * Loads a paginated catalogue list. Changing `path` (filters, search) starts again from page 1;
 * `more()` appends the next page. Stale responses from an older filter are ignored.
 */
export function usePaged<T = any>(path: string, limit = 30) {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(path);

  const load = useCallback(
    async (nextPage: number) => {
      const requested = path;
      setLoading(true);
      setError(null);
      try {
        const sep = path.includes('?') ? '&' : '?';
        const r = await api<Page<T>>(`${path}${sep}page=${nextPage}&limit=${limit}`);
        if (current.current !== requested) return;
        setItems((prev) => (nextPage === 1 ? r.items : [...prev, ...r.items]));
        setTotal(r.total);
        setPage(r.page);
        setPages(r.pages);
      } catch (e) {
        if (current.current === requested) setError((e as Error).message);
      } finally {
        if (current.current === requested) setLoading(false);
      }
    },
    [path, limit],
  );

  useEffect(() => {
    current.current = path;
    setItems([]);
    setPage(0);
    void load(1);
  }, [path, load]);

  return {
    items,
    total,
    loading,
    error,
    hasMore: page < pages,
    more: () => {
      if (!loading && page < pages) void load(page + 1);
    },
    reload: () => load(1),
  };
}
