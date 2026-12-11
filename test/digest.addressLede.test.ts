import { describe, it, expect } from "vitest";
import { addressLede } from "@/lib/digest/renderEmail";

describe("addressLede", () => {
  it("lowercases an ordinary first word so the greeting reads as one sentence", () => {
    expect(addressLede("Ryan", "Another winter morning, and the plan holds.")).toBe("Ryan, another winter morning, and the plan holds.");
    expect(addressLede("Ryan", "The year-end break is five days out.")).toBe("Ryan, the year-end break is five days out.");
    expect(addressLede("Ryan", "Your last promo season starts in March.")).toBe("Ryan, your last promo season starts in March.");
  });

  it("keeps proper nouns, acronyms and 'I' capitalised", () => {
    expect(addressLede("Ryan", "December is nearly done.")).toBe("Ryan, December is nearly done.");
    expect(addressLede("Ryan", "Maya turns 8 next spring.", ["Maya", "Theo"])).toBe("Ryan, Maya turns 8 next spring.");
    expect(addressLede("Ryan", "Theo's graduation is closer than it looks.", ["Maya", "Theo"])).toBe("Ryan, Theo's graduation is closer than it looks.");
    expect(addressLede("Ryan", "S&P futures are flat.")).toBe("Ryan, S&P futures are flat.");
    expect(addressLede("Ryan", "I'd call this a quiet week.")).toBe("Ryan, I'd call this a quiet week.");
    expect(addressLede("Ryan", "Orlando is on the calendar, and Orlando is earned.")).toBe("Ryan, Orlando is on the calendar, and Orlando is earned.");
  });

  it("leaves the lede alone without a name, and never doubles the name", () => {
    expect(addressLede(null, "Another winter morning.")).toBe("Another winter morning.");
    expect(addressLede("Ryan", "Ryan, the break is close.")).toBe("Ryan, the break is close.");
  });
});
