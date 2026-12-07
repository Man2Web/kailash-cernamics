import { describe, expect, it } from "vitest";
import { feetToMm, mmToFeet, parseSize, sameTile, sideProblem, sizeLabel } from "./tile-size";

describe("tile sizes in feet or mm", () => {
  it("names the usual sizes the way the counter says them", () => {
    expect(sizeLabel(300, 450)).toBe("1x1.5 ft");
    expect(sizeLabel(300, 600)).toBe("1x2 ft");
    expect(sizeLabel(400, 400)).toBe("1.3x1.3 ft");
    expect(sizeLabel(600, 600)).toBe("2x2 ft");
    expect(sizeLabel(600, 1200)).toBe("2x4 ft");
    expect(sizeLabel(800, 1600)).toBe("2.6x5.2 ft");
    expect(sizeLabel(1200, 1200)).toBe("4x4 ft");
    expect(sizeLabel(1200, 2400)).toBe("4x8 ft");
    expect(sizeLabel(610, 1220)).toBe("2x4 ft");
  });

  it("names a size kept in mm by its mm", () => {
    expect(sizeLabel(800, 1600, "MM")).toBe("800x1600 mm");
    expect(sizeLabel(600, 1200, "FT")).toBe("2x4 ft");
  });

  it("stores trade feet as the maker's mm and other feet exactly", () => {
    expect(feetToMm(2)).toBe(600);
    expect(feetToMm(1.5)).toBe(450);
    expect(feetToMm(4)).toBe(1200);
    expect(feetToMm(2.6)).toBe(792);
    expect(feetToMm(1.3)).toBe(396);
    expect(feetToMm(0)).toBe(0);
  });

  it("reads back every one-decimal size typed from 0.1 to 20 ft exactly as typed", () => {
    for (let tenths = 1; tenths <= 200; tenths++) {
      const ft = tenths / 10;
      expect(mmToFeet(feetToMm(ft)), `${ft} ft`).toBe(ft);
    }
  });

  it("parses sizes typed in feet or mm", () => {
    const ft = (length: number, width: number, lengthMm: number, widthMm: number, thicknessMm: number | null = null) => ({ unit: "FT", length, width, lengthMm, widthMm, thicknessMm });
    const mm = (length: number, width: number, thicknessMm: number | null = null) => ({ unit: "MM", length, width, lengthMm: length, widthMm: width, thicknessMm });
    expect(parseSize("2x4")).toEqual(ft(2, 4, 600, 1200));
    expect(parseSize(" 2 X 4 ft ")).toEqual(ft(2, 4, 600, 1200));
    expect(parseSize("1.5×1 feet")).toEqual(ft(1.5, 1, 450, 300));
    expect(parseSize("2*2'")).toEqual(ft(2, 2, 600, 600));
    expect(parseSize("600x1200")).toEqual(mm(600, 1200));
    expect(parseSize("800 x 1600 mm")).toEqual(mm(800, 1600));
    expect(parseSize("600x1200x9")).toEqual(mm(600, 1200, 9));
    expect(parseSize("2.6x5.2")).toEqual(ft(2.6, 5.2, 792, 1585));
  });

  it("reads the numbers in the unit picked, unless the text says otherwise", () => {
    expect(parseSize("25x25", "MM")).toMatchObject({ unit: "MM", lengthMm: 25, widthMm: 25 });
    expect(parseSize("2x4", "FT")).toMatchObject({ unit: "FT", lengthMm: 600, widthMm: 1200 });
    expect(parseSize("2x4 ft", "MM")).toMatchObject({ unit: "FT", lengthMm: 600 });
    expect(parseSize("600x1200 mm", "FT")).toMatchObject({ unit: "MM", lengthMm: 600 });
    expect(parseSize("600x1200", "FT")).toBeNull(); // 600 ft
    expect(parseSize("2x4", "MM")).toBeNull(); // 2 mm
    expect(parseSize("2.5x2.5", "MM")).toBeNull(); // mm are whole
  });

  it("explains a side that doesn't fit its unit", () => {
    expect(sideProblem(2.5, "FT")).toBeNull();
    expect(sideProblem(21, "FT", "Length")).toMatch(/at most 20 ft/);
    expect(sideProblem(2.55, "FT")).toMatch(/one decimal/);
    expect(sideProblem(800, "MM")).toBeNull();
    expect(sideProblem(5, "MM")).toMatch(/at least 10 mm/);
    expect(sideProblem(600.5, "MM")).toMatch(/whole mm/);
    expect(sideProblem(0, "MM")).toMatch(/more than 0/);
  });

  it("treats a size either way round as the same tile", () => {
    expect(sameTile({ lengthMm: 600, widthMm: 1200 }, { lengthMm: 1200, widthMm: 600 })).toBe(true);
    expect(sameTile({ lengthMm: 600, widthMm: 1200 }, { lengthMm: 600, widthMm: 600 })).toBe(false);
  });

  it("rejects text that isn't a clear size", () => {
    expect(parseSize("big")).toBeNull();
    expect(parseSize("2x600")).toBeNull();
    expect(parseSize("2.65x4")).toBeNull();
    expect(parseSize("0x4")).toBeNull();
    expect(parseSize("600.5x1200")).toBeNull();
    expect(parseSize("30x30")).toBeNull(); // under 50 reads as feet, and 30 ft is too big
  });
});
