import { pickMacros, macroLine } from "../lib/foodLog";

describe("pickMacros", () => {
  it("flags template picks (calories but no carbs/fat) as unknown", () => {
    expect(pickMacros({ calories: 380, carbs: 0, fat: 0, fiber: 0 })).toEqual({ carbs: 0, fat: 0, fiber: 0, macrosUnknown: true });
  });
  it("keeps real macros", () => {
    expect(pickMacros({ calories: 567, carbs: 87, fat: 8, fiber: 3 })).toEqual({ carbs: 87, fat: 8, fiber: 3 });
  });
  it("treats a zero-calorie item as known", () => {
    expect(pickMacros({ calories: 0, carbs: 0, fat: 0 }).macrosUnknown).toBeUndefined();
  });
});

describe("macroLine", () => {
  it("says not listed instead of 0g", () => {
    expect(macroLine({ protein: 30, carbs: 0, fat: 0, macrosUnknown: true })).toBe("30g P · carbs & fat not listed");
  });
  it("shows full macros when known", () => {
    expect(macroLine({ protein: 33, carbs: 87, fat: 8 })).toBe("33g P · 87g C · 8g F");
  });
});
