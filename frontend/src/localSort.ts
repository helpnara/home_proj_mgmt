import { useState } from "react";
import type { SortState } from "./components/SortHeader";
import { storageGetJson, storageRemove, storageSet } from "./storage";

type Value = string | number | null | undefined;

/**
 * 357 (C9) — 화면 안에서만 정렬하는 표(홈 구성원별 · 구성원역량 사람별). 머리를 누르면 그 열로, 다시 누르면 방향을 바꾼다.
 * 고른 정렬은 브라우저에 기억해 다른 화면에 갔다 와도 그대로. 빈 값(-)은 방향과 상관없이 맨 아래.
 * 모양은 접수 · 과제목록과 같은 `SortHeader`.
 */
export function useLocalSort<T>(storeKey: string, getters: Record<string, (row: T) => Value>) {
  const key = `sort:${storeKey}`;
  const [sort, setSortState] = useState<SortState | null>(() => storageGetJson<SortState | null>(key, null));
  const setSort = (next: SortState | null) => {
    setSortState(next);
    if (next) storageSet(key, JSON.stringify(next));
    else storageRemove(key);
  };
  const header = (sortKey: string, first: "asc" | "desc" = "desc") => ({
    sortKey,
    current: sort,
    first,
    onSort: (next: SortState) => setSort(next),
  });
  const apply = (rows: T[]): T[] => {
    const get = sort ? getters[sort.key] : undefined;
    if (!sort || !get) return rows;
    const sign = sort.order === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      const xe = x === null || x === undefined || x === "";
      const ye = y === null || y === undefined || y === "";
      if (xe || ye) return xe === ye ? 0 : xe ? 1 : -1;
      if (typeof x === "number" && typeof y === "number") return (x - y) * sign;
      return String(x).localeCompare(String(y), "ko") * sign;
    });
  };
  return { sort, setSort, header, apply };
}
