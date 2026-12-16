import { describe, expect, test } from "bun:test";
import { intlLocale, localizeCount, pluralCategory } from "../lib/i18n";

describe("intlLocale", () => {
  test("maps app locales to BCP-47 tags", () => {
    expect(intlLocale("bn")).toBe("bn-BD");
    expect(intlLocale("en")).toBe("en-US");
    expect(intlLocale(undefined)).toBe("en-US");
  });
});

describe("pluralCategory", () => {
  test("english: 1 is one, everything else other", () => {
    expect(pluralCategory("en", 1)).toBe("one");
    expect(pluralCategory("en", 0)).toBe("other");
    expect(pluralCategory("en", 2)).toBe("other");
    expect(pluralCategory("en", 11)).toBe("other");
  });

  test("bangla: 0 and 1 are one (CLDR bn rule), 2+ other", () => {
    expect(pluralCategory("bn", 0)).toBe("one");
    expect(pluralCategory("bn", 1)).toBe("one");
    expect(pluralCategory("bn", 2)).toBe("other");
    expect(pluralCategory("bn", 5)).toBe("other");
  });
});

describe("localizeCount", () => {
  test("bangla uses Bengali digits with lakh grouping", () => {
    expect(localizeCount("bn", 1234)).toBe("১,২৩৪");
    expect(localizeCount("bn", 0)).toBe("০");
  });

  test("english uses Latin digits with thousand grouping", () => {
    expect(localizeCount("en", 1234)).toBe("1,234");
    expect(localizeCount("en", 0)).toBe("0");
  });
});
