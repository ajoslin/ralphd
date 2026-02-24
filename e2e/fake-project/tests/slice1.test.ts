import { describe, expect, test } from "bun:test";
import { add } from "../src/math";

describe("slice1", () => {
  test("adds two numbers deterministically", () => {
    expect(add(1, 2)).toBe(3);
    expect(add(0, 0)).toBe(0);
    expect(add(-1, 1)).toBe(0);
  });
});
