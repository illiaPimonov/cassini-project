"use client";

import { ZONE_STATUSES, type SortOrder, type ZoneStatus } from "@/lib/types";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Field } from "./Field";

export interface Filters {
  status: ZoneStatus | "";
  sort: SortOrder;
}

export function ZoneFilters({ status, sort, onChange }: Filters & { onChange: (f: Filters) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Status">
        <NativeSelect
          className="w-full"
          value={status}
          onChange={(e) => onChange({ status: e.target.value as Filters["status"], sort })}
        >
          <NativeSelectOption value="">All statuses</NativeSelectOption>
          {ZONE_STATUSES.map((s) => (
            <NativeSelectOption key={s} value={s}>
              {s}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Sort">
        <NativeSelect className="w-full" value={sort} onChange={(e) => onChange({ status, sort: e.target.value as SortOrder })}>
          <NativeSelectOption value="newest">Newest first</NativeSelectOption>
          <NativeSelectOption value="oldest">Oldest first</NativeSelectOption>
        </NativeSelect>
      </Field>
    </div>
  );
}
