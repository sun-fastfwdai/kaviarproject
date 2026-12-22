import { describe, expect, it } from "vitest";
import { paceLabel, whole, BURST_MAX, BURST_MIN, DAILY_MAX, DAILY_MIN, EVERY_MAX, EVERY_MIN } from "@/lib/mail/data";

describe("mail pace", () => {
  it("accepts whole numbers inside the brand limits", () => {
    expect(whole("30", DAILY_MIN, DAILY_MAX)).toBe(30);
    expect(whole("5", BURST_MIN, BURST_MAX)).toBe(5);
    expect(whole("1", EVERY_MIN, EVERY_MAX)).toBe(1);
  });

  it("rejects a pace the save form cannot store", () => {
    expect(whole("0", EVERY_MIN, EVERY_MAX)).toBeNull();
    expect(whole("1.5", BURST_MIN, BURST_MAX)).toBeNull();
    expect(whole("61", EVERY_MIN, EVERY_MAX)).toBeNull();
    expect(whole("", DAILY_MIN, DAILY_MAX)).toBeNull();
  });

  it("names the saved pace as emails in each window", () => {
    expect(paceLabel(5, 1)).toBe("5 every 1 min");
  });
});
