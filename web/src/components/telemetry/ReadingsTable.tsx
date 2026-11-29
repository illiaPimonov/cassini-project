import { formatValue } from "@/lib/aggregates";
import { formatUtc } from "@/lib/format";
import { windowLabel, type ReadingsViewProps } from "./AggregatesPanel";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "../Feedback";

export function ReadingsTable({ readings, window, unit }: ReadingsViewProps) {
  if (readings.length === 0) {
    return (
      <Card asChild className="gap-3 p-4 lg:col-span-full">
        <section aria-label="Readings table">
          <EmptyState>No measurements</EmptyState>
        </section>
      </Card>
    );
  }
  return (
    <Card asChild className="table-wrap gap-0 p-0 lg:col-span-full">
      <section aria-label="Readings table">
        <Table
          containerClassName="max-h-[420px] overflow-auto"
          className="caption-top tabular-nums"
          data-window-from={window.from}
          data-window-to={window.to}
        >
          <TableCaption className="mt-0 px-4 py-3 text-left text-xs">Readings {windowLabel(window)}</TableCaption>
          <TableHeader className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--border)]">
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className="pl-4 text-muted-foreground">#</TableHead>
              <TableHead scope="col" className="text-muted-foreground">Observed</TableHead>
              <TableHead scope="col" className="text-right text-muted-foreground">Value ({unit})</TableHead>
              <TableHead scope="col" className="pr-4 text-muted-foreground">Received</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {readings.map((r) => (
              <TableRow key={r.sequence}>
                <TableCell className="pl-4 text-muted-foreground">{r.sequence}</TableCell>
                <TableCell>{formatUtc(r.observedAt)}</TableCell>
                <TableCell className="text-right font-medium text-primary" data-testid="reading-value">
                  {formatValue(r.value)}
                </TableCell>
                <TableCell className="pr-4 text-muted-foreground">{formatUtc(r.receivedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </Card>
  );
}
