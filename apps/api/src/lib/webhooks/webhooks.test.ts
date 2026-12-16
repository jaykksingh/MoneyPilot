import { describe, expect, it } from "vitest";
import { constantTimeEqual, signHmac, verifyHmacSignature } from "./index";

describe("HMAC signatures", () => {
  it("verifies hex and base64 signatures in constant time", () => {
    const sig = signHmac("s3cret", '{"a":1}');
    expect(verifyHmacSignature({ secret: "s3cret", payload: '{"a":1}', signature: sig })).toBe(true);
    expect(verifyHmacSignature({ secret: "s3cret", payload: '{"a":2}', signature: sig })).toBe(false);
    expect(verifyHmacSignature({ secret: "other", payload: '{"a":1}', signature: sig })).toBe(false);
    expect(verifyHmacSignature({ secret: "s3cret", payload: '{"a":1}', signature: sig.slice(0, 10) })).toBe(
      false,
    );
    const b64 = signHmac("s3cret", "x", "sha512", "base64");
    expect(
      verifyHmacSignature({
        secret: "s3cret",
        payload: "x",
        signature: b64,
        algorithm: "sha512",
        encoding: "base64",
      }),
    ).toBe(true);
  });

  it("matches the RFC 4231 test case 2 vector", () => {
    expect(signHmac("Jefe", "what do ya want for nothing?")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("constantTimeEqual", () => {
    expect(constantTimeEqual("client-state", "client-state")).toBe(true);
    expect(constantTimeEqual("client-state", "client-statf")).toBe(false);
    expect(constantTimeEqual("short", "longer value")).toBe(false);
  });
});
