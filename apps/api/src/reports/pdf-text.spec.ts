import { drawable, hasArabic, visualOrder } from "./pdf-text";

const words = (text: string) => text.split(" ").map((value) => ({ value, rtl: /[؀-ۿ]/.test(value) }));
const show = (list: Array<{ value: string }>) => list.map((word) => word.value).join(" ");

describe("PDF text layout", () => {
  it("orders an Arabic sentence right to left, keeping numbers and English left to right", () => {
    // Visual order is listed left to right on the page, so an Arabic sentence appears reversed here.
    expect(show(visualOrder(words("متابعة انقطاع الشبكة"), true))).toBe("الشبكة انقطاع متابعة");
    expect(show(visualOrder(words("الصراف 12 معطل من NCR اليوم"), true))).toBe("اليوم NCR من معطل 12 الصراف");
    expect(show(visualOrder(words("ATM 12 down وكيل الصيانة coming"), false))).toBe("ATM 12 down الصيانة وكيل coming");
    expect(show(visualOrder(words("Plain English stays as typed"), false))).toBe("Plain English stays as typed");
  });

  it("keeps Arabic and Western text, and marks characters no bundled font has", () => {
    expect(drawable("  متابعة\n  ATM  ")).toEqual({ text: "متابعة ATM", replaced: false });
    expect(drawable("Alarm 🚨 Привет")).toEqual({ text: "Alarm ? ??????", replaced: true });
    expect(hasArabic("ATM 12")).toBe(false);
    expect(hasArabic("الصراف 12")).toBe(true);
  });
});
