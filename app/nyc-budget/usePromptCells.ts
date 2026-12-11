"use client";

import { isRowColorKey } from "./row-colors";
import { useEffect, useRef, useState } from "react";

import type { RowChange } from "./budget-rows";
import { isColumnWidthKey } from "./column-widths";

type StoredCell = {
  sheet: string;
  cell: string;
  formula: null;
  cell_value: string;
};

const keyFor = (sheet: string, cell: string) => `${sheet}:${cell}`;

export function usePromptCells(endpoint: string) {
  const [records, setRecords] = useState<Record<string, StoredCell>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [toast, setToast] = useState<{ text: string; error: boolean }>();
  const writes = useRef(Promise.resolve());
  const pending = useRef(0);
  const revision = useRef(0);

  useEffect(() => {
    const abort = new AbortController();
    async function refresh() {
      const observedRevision = revision.current;
      try {
        const response = await fetch(endpoint, { signal: abort.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Could not load the budget.");
        const rows: StoredCell[] = await response.json();
        if (!abort.signal.aborted && observedRevision === revision.current && pending.current === 0) {
          replaceRecords(rows);
          setLoaded(true);
          setLoadFailed(false);
        }
      } catch {
        if (!abort.signal.aborted) setLoadFailed(true);
      }
    }
    void refresh();
    return () => { abort.abort(); };
  }, [endpoint]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  function replaceRecords(rows: StoredCell[]) {
    setRecords(Object.fromEntries(rows.map((record) => [keyFor(record.sheet, record.cell), record])));
  }

  function valuesFor(sheet: string): Record<string, string> {
    return Object.fromEntries(Object.values(records).flatMap((record) =>
      record.sheet === sheet && record.formula === null ? [[record.cell, record.cell_value]] : [],
    ));
  }

  function enqueue(write: () => Promise<void>) {
    pending.current++;
    revision.current++;
    writes.current = writes.current.then(write).catch((error) => {
      setToast({ text: error instanceof Error ? error.message : "Could not save the cell.", error: true });
    }).finally(() => {
      pending.current--;
      revision.current++;
    });
    return writes.current;
  }

  function edit(sheet: string, cell: string, value: string, layout?: { revision: number; storageCell: string }) {
    const key = keyFor(sheet, layout?.storageCell ?? cell);
    if (sheet !== "settings" && /^\s*=?\s*PROMPT\s*\(/i.test(value)) {
      setToast({ text: "Research workflows have been removed. Enter a value or spreadsheet formula.", error: true });
      return;
    }
    const existing = records[key];
    if (existing?.cell_value === value && pending.current === 0) return;

    if (sheet === "settings" && (isColumnWidthKey(cell) || isRowColorKey(cell))) {
      setRecords((previous) => ({ ...previous, [key]: { sheet, cell, formula: null, cell_value: value } }));
    }

    enqueue(async () => {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sheet, cell, value, formula: null, revision: layout?.revision }),
      });
      if (response.status === 404) {
        if (layout) throw new Error("Could not save the cell.");
        setRecords((previous) => ({ ...previous, [key]: { sheet, cell, formula: null, cell_value: value } }));
        return;
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not save the cell.");
      if (sheet !== "settings" || !(isColumnWidthKey(cell) || isRowColorKey(cell))) setRecords((previous) => ({ ...previous, [key]: result }));

    });
  }

  function changeRow(change: RowChange, revision: number) {
    return enqueue(async () => {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...change, revision }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not save the row change.");
      replaceRecords(result);
    });
  }

  return { valuesFor, edit, changeRow, loaded, loadFailed, toast };
}
