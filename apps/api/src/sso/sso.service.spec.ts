import { checkIdentity, normalizeDomains, resolveIssuer, SsoFailure } from "./sso.service";

describe("single sign-on rules", () => {
  it("trusts one Entra tenant, Google, or an HTTPS issuer", () => {
    expect(resolveIssuer({ provider: "ENTRA", tenant: "72F988BF-86F1-41AF-91AB-2D7CD011DB47" })).toBe("https://login.microsoftonline.com/72f988bf-86f1-41af-91ab-2d7cd011db47/v2.0");
    expect(resolveIssuer({ provider: "ENTRA", tenant: "bankdhofar.onmicrosoft.com" })).toBe("https://login.microsoftonline.com/bankdhofar.onmicrosoft.com/v2.0");
    expect(() => resolveIssuer({ provider: "ENTRA", tenant: "common" })).toThrow(/not "common"/);
    expect(() => resolveIssuer({ provider: "ENTRA", tenant: "../evil" })).toThrow(/Directory \(tenant\) ID/);
    expect(resolveIssuer({ provider: "GOOGLE", issuer: "https://evil.example" })).toBe("https://accounts.google.com");
    expect(resolveIssuer({ provider: "OIDC", issuer: "https://id.bank.com/realms/staff/" })).toBe("https://id.bank.com/realms/staff");
    expect(() => resolveIssuer({ provider: "OIDC", issuer: "http://id.bank.com" })).toThrow(/https/);
  });

  it("accepts company domains only", () => {
    expect(normalizeDomains([" Bank.COM", "@bank.om", "bank.com"])).toEqual(["bank.com", "bank.om"]);
    expect(() => normalizeDomains([])).toThrow(/at least one/);
    expect(() => normalizeDomains(["gmail.com"])).toThrow(/public email service/);
    expect(() => normalizeDomains(["not a domain"])).toThrow(/not an email domain/);
  });

  it("takes the email the provider vouches for, inside the company's domains", () => {
    expect(checkIdentity("ENTRA", ["bank.com"], { preferred_username: "Aisha@Bank.com" })).toBe("aisha@bank.com");
    expect(checkIdentity("OIDC", ["bank.com"], { email: "aisha@bank.com", email_verified: true })).toBe("aisha@bank.com");
    const failure = (run: () => unknown) => { try { run(); } catch (error) { return (error as SsoFailure).code; } return null; };
    expect(failure(() => checkIdentity("OIDC", ["bank.com"], { email: "aisha@bank.com", email_verified: false }))).toBe("unverified");
    expect(failure(() => checkIdentity("ENTRA", ["bank.com"], { preferred_username: "aisha@other.com" }))).toBe("domain");
    expect(failure(() => checkIdentity("OIDC", ["bank.com"], { sub: "x" }))).toBe("no-email");
    expect(failure(() => checkIdentity("GOOGLE", ["bank.com"], { email: "aisha@bank.com", email_verified: true }))).toBe("domain");
    expect(checkIdentity("GOOGLE", ["bank.com"], { email: "aisha@bank.com", email_verified: true, hd: "bank.com" })).toBe("aisha@bank.com");
  });
});
