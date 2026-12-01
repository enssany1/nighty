import { BadRequestException } from "@nestjs/common";
import { normalizeTagName } from "./tags.service";

describe("Tag boundaries", () => {
  it("normalizes editable Tag names", () => {
    expect(normalizeTagName("  Major Incident  ")).toBe("major-incident");
    expect(() => normalizeTagName("***")).toThrow(BadRequestException);
    expect(normalizeTagName("#Network Issues")).toBe("network-issues");
    expect(normalizeTagName("ATM_switch  -- outages")).toBe("atm-switch-outages");
    expect(() => normalizeTagName("#")).toThrow("Enter a Tag name");
    expect(() => normalizeTagName("شبكة")).toThrow(/English letters/);
    expect(() => normalizeTagName("x".repeat(81))).toThrow(/at most 80/);
  });
});
