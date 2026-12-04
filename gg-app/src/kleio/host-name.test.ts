import { afterEach, describe, expect, it } from "vitest";
import {
  atStart,
  isKeyName,
  isThisMac,
  rememberThisMacHost,
  shortHost,
  THIS_MAC,
} from "./host-name";

const HERE = "kleio-0742f22131e78015";

afterEach(() => rememberThisMacHost(null));

describe("shortHost", () => {
  it("shortens a name and keeps an address whole", () => {
    expect(shortHost("mac-mini-1.taila6c237.ts.net")).toBe("mac-mini-1");
    expect(shortHost("100.64.0.9")).toBe("100.64.0.9");
    expect(shortHost("fd7a:115c::9")).toBe("fd7a:115c::9");
  });

  it("calls the host on this Mac this Mac, not its key's name", () => {
    // Until Rust has said which host is here, it's a host like any other.
    expect(shortHost(HERE)).toBe("your host");
    rememberThisMacHost(`${HERE}\n`);
    expect(shortHost(HERE)).toBe("this Mac");
    expect(shortHost(` ${HERE} `)).toBe(THIS_MAC);
    expect(isThisMac(HERE)).toBe(true);
  });

  it("leaves a host on another computer its real name, and never shows a key's name", () => {
    rememberThisMacHost(HERE);
    // The iPhone, or another Mac, paired with a host that has no public address.
    expect(shortHost("kleio-369edd05d0b35ed9")).toBe("your host");
    expect(isKeyName("kleio-369EDD05D0B35ED9")).toBe(true);
    // Only the key's exact shape: a machine really called kleio-… keeps its name.
    expect(shortHost("kleio-studio.taila6c237.ts.net")).toBe("kleio-studio");
    expect(isKeyName("kleio-369edd05")).toBe(false);
    expect(shortHost("mac-mini-1.taila6c237.ts.net")).toBe("mac-mini-1");
    expect(isThisMac("mac-mini-1.taila6c237.ts.net")).toBe(false);
    expect(isThisMac(null)).toBe(false);
  });

  it("forgets it when Rust says there's none, as off the Mac and in older builds", () => {
    rememberThisMacHost(HERE);
    rememberThisMacHost(undefined);
    expect(isThisMac(HERE)).toBe(false);
    expect(shortHost(HERE)).toBe("your host");
    rememberThisMacHost("  ");
    expect(isThisMac("")).toBe(false);
  });
});

describe("atStart", () => {
  it("opens a sentence with This Mac or Your host, and leaves a real name alone", () => {
    expect(atStart("this Mac")).toBe("This Mac");
    expect(atStart("your host")).toBe("Your host");
    expect(atStart("mac-mini-1")).toBe("mac-mini-1");
    expect(atStart("kleio-0742f22131e78015")).toBe("kleio-0742f22131e78015");
  });
});
