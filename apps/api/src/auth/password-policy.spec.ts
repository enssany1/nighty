import { passwordExpiry, passwordProblems, temporaryPassword } from "./password-policy";

describe("password policy", () => {
  const plain = { passwordMinLength: 12, passwordRequireMix: false };
  const strict = { passwordMinLength: 14, passwordRequireMix: true };

  it("enforces the company's minimum length, counting characters rather than bytes", () => {
    expect(passwordProblems("short-one", plain)).toEqual(["Use at least 12 characters."]);
    expect(passwordProblems("long enough pass", plain)).toEqual([]);
    expect(passwordProblems("كلمة-مرور-طويلة", plain)).toEqual([]);
  });

  it("lists exactly what a mixed password is missing", () => {
    expect(passwordProblems("alllowercaseletters", strict)).toEqual(["Include an uppercase letter, a digit, a symbol."]);
    expect(passwordProblems("Mixed-Case-and-2026", strict)).toEqual([]);
  });

  it("rejects passwords that contain the username or a part of the name", () => {
    expect(passwordProblems("aisha-is-on-shift-2026", plain, { username: "aisha" })).toEqual(["Do not include your username or name."]);
    expect(passwordProblems("Rahman-on-night-shift", plain, { username: "a.r", displayName: "Aisha Rahman" })).toEqual(["Do not include your username or name."]);
    expect(passwordProblems("night-shift-handover", plain, { username: "al", displayName: "Al" })).toEqual([]);
  });

  it("generates temporary passwords that meet the strictest rules", () => {
    for (const minLength of [8, 12, 40, 128]) {
      const password = temporaryPassword(minLength);
      expect(password.length).toBe(Math.max(20, minLength));
      expect(passwordProblems(password, { passwordMinLength: minLength, passwordRequireMix: true })).toEqual([]);
    }
    expect(temporaryPassword()).not.toBe(temporaryPassword());
  });

  it("works out when a password expires", () => {
    const changed = new Date("2026-01-01T00:00:00Z");
    expect(passwordExpiry(changed, 0)).toBeNull();
    expect(passwordExpiry(changed, 90)?.toISOString()).toBe("2026-04-01T00:00:00.000Z");
  });
});
