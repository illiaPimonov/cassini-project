"use client";

import { ZONE_STATUSES, type SortOrder, type ZoneStatus } from "@/lib/types";

export interface Filters {
  status: ZoneStatus | "";
  sort: SortOrder;
}

export function ZoneFilters({ status, sort, onChange }: Filters & { onChange: (f: Filters) => void }) {
  return (
    <div className="filters">
      <label>
        Status
        <select value={status} onChange={(e) => onChange({ status: e.target.value as Filters["status"], sort })}>
          <option value="">All statuses</option>
          {ZONE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label>
        Sort
        <select value={sort} onChange={(e) => onChange({ status, sort: e.target.value as SortOrder })}>
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
      </label>
    </div>
  );
}
