import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/env/server", () => ({
  serverEnv: {
    BETTER_AUTH_URL: "https://takineo-app.netlify.app",
  },
}));

import { SITE_URL } from "@/lib/site";
import {
  getTrustedApplicationOrigins,
  isTrustedApplicationOrigin,
} from "@/lib/security/trusted-origins";

describe("Talkinu trusted auth origins", () => {
  it("trusts the canonical site even when BETTER_AUTH_URL is the Netlify identity", () => {
    const origins = getTrustedApplicationOrigins();

    expect(origins).toEqual(
      expect.arrayContaining([
        "https://takineo-app.netlify.app",
        "https://www.takineo-app.netlify.app",
        new URL(SITE_URL).origin,
        "https://www.talkinu.com",
      ]),
    );
  });

  it("accepts apex and www Talkinu origins", () => {
    expect(isTrustedApplicationOrigin("https://talkinu.com")).toBe(true);
    expect(isTrustedApplicationOrigin("https://www.talkinu.com/")).toBe(true);
  });

  it("rejects missing and foreign origins", () => {
    expect(isTrustedApplicationOrigin(null)).toBe(false);
    expect(isTrustedApplicationOrigin("https://evil.example")).toBe(false);
  });
});
