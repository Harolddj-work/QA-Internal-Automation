import type { ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/shared/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";

export function HistoryList({ title, columns, rows, empty, footer }: {
  title: string;
  columns: string[];
  rows: Array<{ id: string; cells: ReactNode[] }>;
  empty: string;
  footer?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader><CardTitle>{title}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {rows.length === 0 ? <p className="text-sm text-[var(--text-muted)]">{empty}</p> : (
          <TableContainer>
            <Table aria-label={title}>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {columns.map((column) => (
                    <TableHead key={column} scope="col">
                      {column}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map(({ id, cells }) => (
                  <TableRow key={id}>
                    {cells.map((cell, index) => (
                      <TableCell key={columns[index]} className="align-top">
                        {cell}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {footer}
      </CardContent>
    </Card>
  );
}

export const HISTORY_PAGE_SIZE = 10;

export function readHistoryPage(value: string | string[] | undefined) {
  const page = typeof value === "string" ? Number(value) : 1;
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1;
}

export function HistoryPageLinks({ page, count, pageSize = HISTORY_PAGE_SIZE, href }: {
  page: number; count: number; pageSize?: number; href: (page: number) => string;
}) {
  const pages = Math.max(1, Math.ceil(count / pageSize));
  if (pages === 1 && page === 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
      <p className="text-xs text-[var(--text-muted)]">{count.toLocaleString()} records · Page {page} of {pages}</p>
      <div className="flex gap-2">
        {page > pages ? <Button variant="outline" size="sm" asChild><Link href={href(pages)}>Last page</Link></Button> : null}
        {page > 1 && page <= pages ? <Button variant="outline" size="sm" asChild><Link href={href(page - 1)}>Previous</Link></Button> : null}
        {page < pages ? <Button variant="outline" size="sm" asChild><Link href={href(page + 1)}>Next</Link></Button> : null}
      </div>
    </div>
  );
}

export function historyTimestamp(value: string) {
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(value));
}
