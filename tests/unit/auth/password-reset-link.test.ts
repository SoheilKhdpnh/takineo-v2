import { describe, expect, it } from "vitest";

import {
  isDeliverableAccountEmail,
  isPasswordResetDeliveryUrl,
} from "@/lib/domain/password-reset-link";

const origin = "https://talkinu.com";
const token = "abcDEFghijkLMNop";
const validUrl =
  `${origin}/api/auth/reset-password/${token}?callbackURL=` +
  encodeURIComponent("/fa/reset-password");

describe("password reset delivery rules", () => {
  it("accepts a Gmail address and rejects phone-only accounts", () => {
    expect(isDeliverableAccountEmail("learner@gmail.com")).toBe(true);
    expect(
      isDeliverableAccountEmail("989141111111@phone.talkinu.invalid"),
    ).toBe(false);
    expect(isDeliverableAccountEmail("not-an-email")).toBe(false);
  });

  it("accepts only Talkinu's own reset link", () => {
    expect(isPasswordResetDeliveryUrl(validUrl, origin)).toBe(true);
    expect(
      isPasswordResetDeliveryUrl(
        "https://evil.example/api/auth/reset-password/abcDEFghijkLMNop?callbackURL=%2Ffa%2Freset-password",
        origin,
      ),
    ).toBe(false);
    expect(
      isPasswordResetDeliveryUrl(
        `${origin}/api/auth/reset-password/${token}?callbackURL=` +
          encodeURIComponent("https://evil.example/reset"),
        origin,
      ),
    ).toBe(false);
  });
});
