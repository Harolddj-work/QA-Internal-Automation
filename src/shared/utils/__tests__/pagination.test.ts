import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clampPage,
  DEFAULT_PAGE_SIZE,
  getPageNumbers,
  getPaginationBounds,
  PAGE_SIZE_OPTIONS,
  paginateItems,
} from "../pagination.ts";

describe("Pagination Utilities (Task 13)", () => {
  it("1. handles empty datasets safely", () => {
    const bounds = getPaginationBounds(1, DEFAULT_PAGE_SIZE, 0);
    assert.deepEqual(bounds, {
      currentPage: 1,
      totalPages: 1,
      startIndex: 0,
      endIndex: 0,
      displayStart: 0,
      displayEnd: 0,
    });
    assert.deepEqual(paginateItems([], 3, 10), []);
    assert.deepEqual(getPageNumbers(1, bounds.totalPages), [1]);
  });

  it("2. clamps out-of-range page numbers cleanly", () => {
    assert.equal(clampPage(0, 45, 10), 1);
    assert.equal(clampPage(-4, 45, 10), 1);
    assert.equal(clampPage(99, 45, 10), 5);
    assert.equal(clampPage(Number.NaN, 45, 10), 1);
  });

  it("3. adjusts bounds accurately when dataset shrinks", () => {
    // Previously on page 5 of 50 items, dataset shrinks to 15 items
    const bounds = getPaginationBounds(5, 10, 15);
    assert.equal(bounds.currentPage, 2);
    assert.equal(bounds.totalPages, 2);
    assert.equal(bounds.displayStart, 11);
    assert.equal(bounds.displayEnd, 15);
  });

  it("4. paginates 240+ records across 5, 10, 25, and 50 page sizes without mutation or duplication", () => {
    const records = Array.from({ length: 240 }, (_, i) => ({
      id: `TC-${String(i + 1).padStart(3, "0")}`,
    }));
    const originalSnapshot = records.map((r) => r.id);

    for (const size of PAGE_SIZE_OPTIONS) {
      const totalPages = Math.ceil(records.length / size);
      const collected: string[] = [];

      for (let page = 1; page <= totalPages; page += 1) {
        const slice = paginateItems(records, page, size);
        if (page < totalPages) {
          assert.equal(slice.length, size);
        } else {
          assert.equal(slice.length, records.length - (totalPages - 1) * size);
        }
        collected.push(...slice.map((item) => item.id));
      }

      assert.equal(collected.length, 240);
      assert.equal(new Set(collected).size, 240);
      assert.deepEqual(collected, originalSnapshot);
    }

    // Confirm source array was never mutated
    assert.deepEqual(
      records.map((r) => r.id),
      originalSnapshot,
    );
  });

  it("5. computes correct page-size change bounds on a 240-record dataset", () => {
    const bounds5 = getPaginationBounds(1, 5, 240);
    assert.equal(bounds5.totalPages, 48);
    assert.equal(bounds5.displayStart, 1);
    assert.equal(bounds5.displayEnd, 5);

    const bounds10 = getPaginationBounds(1, 10, 240);
    assert.equal(bounds10.totalPages, 24);
    assert.equal(bounds10.displayStart, 1);
    assert.equal(bounds10.displayEnd, 10);

    const bounds25 = getPaginationBounds(1, 25, 240);
    assert.equal(bounds25.totalPages, 10);
    assert.equal(bounds25.displayStart, 1);
    assert.equal(bounds25.displayEnd, 25);

    const bounds50 = getPaginationBounds(1, 50, 240);
    assert.equal(bounds50.totalPages, 5);
    assert.equal(bounds50.displayStart, 1);
    assert.equal(bounds50.displayEnd, 50);

    const lastPage50 = getPaginationBounds(5, 50, 240);
    assert.equal(lastPage50.displayStart, 201);
    assert.equal(lastPage50.displayEnd, 240);
  });

  it("6. generates page number tokens with ellipses for long page ranges", () => {
    assert.deepEqual(getPageNumbers(1, 5), [1, 2, 3, 4, 5]);
    assert.deepEqual(getPageNumbers(1, 24), [1, 2, 3, 4, "ellipsis", 24]);
    assert.deepEqual(
      getPageNumbers(12, 24),
      [1, "ellipsis", 11, 12, 13, "ellipsis", 24],
    );
    assert.deepEqual(getPageNumbers(24, 24), [1, "ellipsis", 21, 22, 23, 24]);
  });
});
