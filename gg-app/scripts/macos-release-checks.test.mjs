// Unit tests for macos-release-checks.mjs on outputs captured from codesign and
// spctl on macOS. verifyNested gets a stand-in codesign, so this runs on every OS.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  NODE_ENTITLEMENTS,
  isMachO,
  missingArt,
  missingEntitlements,
  parseCodesignDetails,
  parseSpctl,
  verifyNested,
} from "./macos-release-checks.mjs";

it("pins the Mac release floor and uses the visible setup choices", () => {
  const script = readFileSync(new URL("publish-update.mjs", import.meta.url), "utf8");
  const setup = readFileSync(new URL("../src/kleio/WhereKleioLives.tsx", import.meta.url), "utf8");
  expect(script).toContain('minimumSystemVersion: "14.0"');
  expect(script).toContain("Update the host before pairing");
  expect(script).toContain("grant admin only to your own devices");
  expect(script).toContain("GitHub account");
  expect(script).toContain('"--config", config');
  expect(script).toContain('"LSMinimumSystemVersion", "raw", plist]) !== "14.0"');
  for (const label of ["Get started on this Mac", "Connect to another Mac"]) {
    expect(setup).toContain(label);
    expect(script).toContain(label);
  }
});

it("names each of the gods' pictures a release would be built without", () => {
  const root = mkdtempSync(join(tmpdir(), "kleio-art-"));
  try {
    mkdirSync(join(root, "src", "olympus"), { recursive: true });
    copyFileSync(
      new URL("../src/olympus/art.ts", import.meta.url),
      join(root, "src", "olympus", "art.ts"),
    );
    const all = missingArt(root);
    expect(all).toHaveLength(65);
    for (const folder of ["cameos", "poses"])
      mkdirSync(join(root, "private-art", "olympus", folder), { recursive: true });
    for (const path of all.slice(1)) writeFileSync(join(root, path), "");
    expect(missingArt(root)).toEqual([all[0]]);
    writeFileSync(join(root, all[0]), "");
    expect(missingArt(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const DEVELOPER_ID = `Executable=/tmp/Kleio.app/Contents/MacOS/ggnode
Identifier=ggnode
Format=Mach-O thin (arm64)
CodeDirectory v=20500 size=219346 flags=0x10000(runtime) hashes=6844+7 location=embedded
Hash type=sha256 size=32
CDHash=af21f42a36ec8ce89ce3bc4e5981c086655acc78
Signature size=9046
Authority=Developer ID Application: William McKie (35MTH2SNXQ)
Authority=Developer ID Certification Authority
Authority=Apple Root CA
Timestamp=29 Nov 2026 at 22:51:23
Info.plist=not bound
TeamIdentifier=35MTH2SNXQ
Runtime Version=15.0.0
Sealed Resources=none
Internal requirements count=1 size=168`;

const NO_TIMESTAMP = DEVELOPER_ID.replace(/^Timestamp=.*$/m, "Signed Time=29 Nov 2026 at 22:51:23");
const NO_RUNTIME = DEVELOPER_ID.replace("flags=0x10000(runtime)", "flags=0x0(none)");

const ADHOC = `Executable=/tmp/a
Identifier=a
Format=Mach-O thin (arm64)
CodeDirectory v=20400 size=250 flags=0x20002(adhoc,linker-signed) hashes=5+0 location=embedded
Hash type=sha256 size=32
CDHash=e286dc83879a766fb6bfb4e41b02e9cd0f44923c
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
Sealed Resources=none
Internal requirements=none`;

const ENTITLEMENTS_XML =
  '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/><key>com.apple.security.device.audio-input</key><true/><key>com.apple.security.device.camera</key><true/></dict></plist>';

const word = (...values) => {
  const buffer = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => buffer.writeUInt32BE(value, i * 4));
  return buffer;
};

describe("isMachO", () => {
  it("knows thin Mach-O in both byte orders and both widths", () => {
    for (const magic of [0xcffaedfe, 0xcefaedfe, 0xfeedfacf, 0xfeedface])
      expect(isMachO(word(magic, 0x0c000001))).toBe(true);
  });

  it("knows universal binaries but not Java class files", () => {
    expect(isMachO(word(0xcafebabe, 2))).toBe(true);
    expect(isMachO(word(0xcafebabf, 2))).toBe(true);
    expect(isMachO(word(0xcafebabe, 0x00000034))).toBe(false); // class file, Java 8
    expect(isMachO(word(0xcafebabe, 0))).toBe(false);
  });

  it("rejects ELF, PE, scripts and short files", () => {
    expect(isMachO(Buffer.from("\x7fELF\x02\x01\x01\x00", "latin1"))).toBe(false);
    expect(isMachO(Buffer.from("MZ\x90\x00\x03\x00\x00\x00", "latin1"))).toBe(false);
    expect(isMachO(Buffer.from("#!/bin/sh\n"))).toBe(false);
    expect(isMachO(Buffer.from([0xcf, 0xfa]))).toBe(false);
    expect(isMachO(word(0xcafebabe))).toBe(false);
  });
});

describe("parseCodesignDetails", () => {
  it("reads a Developer ID signature", () => {
    expect(parseCodesignDetails(DEVELOPER_ID)).toEqual({
      signed: true,
      adhoc: false,
      runtime: true,
      timestamp: "29 Nov 2026 at 22:51:23",
      teamId: "35MTH2SNXQ",
      authorities: [
        "Developer ID Application: William McKie (35MTH2SNXQ)",
        "Developer ID Certification Authority",
        "Apple Root CA",
      ],
    });
  });

  it("treats a signing time without a timestamp as no timestamp", () => {
    expect(parseCodesignDetails(NO_TIMESTAMP).timestamp).toBeNull();
  });

  it("sees a missing hardened runtime", () => {
    expect(parseCodesignDetails(NO_RUNTIME).runtime).toBe(false);
  });

  it("reads ad-hoc and unsigned code", () => {
    expect(parseCodesignDetails(ADHOC)).toMatchObject({
      signed: true,
      adhoc: true,
      runtime: false,
      timestamp: null,
      teamId: null,
      authorities: [],
    });
    expect(parseCodesignDetails("u: code object is not signed at all").signed).toBe(false);
  });
});

describe("missingEntitlements", () => {
  it("finds nothing missing on the shipped entitlements", () => {
    expect(missingEntitlements(ENTITLEMENTS_XML)).toEqual([]);
  });

  it("names each missing or false entitlement", () => {
    const partial = ENTITLEMENTS_XML.replace(
      "<key>com.apple.security.cs.allow-jit</key><true/>",
      "<key>com.apple.security.cs.allow-jit</key><false/>",
    ).replace("<key>com.apple.security.cs.disable-library-validation</key><true/>", "");
    expect(missingEntitlements(partial)).toEqual([
      "com.apple.security.cs.allow-jit",
      "com.apple.security.cs.disable-library-validation",
    ]);
    expect(missingEntitlements("")).toEqual(NODE_ENTITLEMENTS);
  });
});

describe("parseSpctl", () => {
  it("accepts a notarized app or disk image", () => {
    const text =
      "Kleio_2.2.0_aarch64.dmg: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: William McKie (35MTH2SNXQ)";
    expect(parseSpctl(text)).toEqual({
      accepted: true,
      source: "Notarized Developer ID",
      notarized: true,
    });
  });

  it("rejects an unnotarized app", () => {
    const text =
      "Kleio.app: rejected\nsource=Unnotarized Developer ID\norigin=Developer ID Application: William McKie (35MTH2SNXQ)";
    expect(parseSpctl(text)).toEqual({
      accepted: false,
      source: "Unnotarized Developer ID",
      notarized: false,
    });
  });
});

describe("verifyNested", () => {
  const temps = [];
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function app(files) {
    const root = mkdtempSync(join(tmpdir(), "release-checks-test-"));
    temps.push(root);
    const appPath = join(root, "Kleio.app");
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(appPath, name, ".."), { recursive: true });
      writeFileSync(join(appPath, name), content);
    }
    return appPath;
  }

  const machO = word(0xcffaedfe, 0x0c000001, 0);
  const codesignFrom = (outputs) => (args) => {
    const path = args[args.length - 1];
    const entry = Object.entries(outputs).find(([name]) => path.endsWith(name));
    if (!entry) return { status: 1, stdout: "", text: `${path}: code object is not signed at all` };
    const [details, xml = ""] = entry[1];
    return args[1] === "--entitlements"
      ? { status: 0, stdout: xml, text: xml }
      : { status: 0, stdout: "", text: details };
  };

  it("passes a fully signed app and skips non-Mach-O files", () => {
    const appPath = app({
      "Contents/MacOS/gg-app": machO,
      "Contents/MacOS/ggnode": machO,
      "Contents/Resources/sidecar/node_modules/sharp.node": machO,
      "Contents/Resources/sidecar/app-sidecar.mjs": "export {};\n",
      "Contents/Resources/sidecar/linux.so": Buffer.from("\x7fELF\x02\x01\x01\x00", "latin1"),
    });
    const result = verifyNested(
      appPath,
      "35MTH2SNXQ",
      codesignFrom({
        "gg-app": [DEVELOPER_ID, ENTITLEMENTS_XML],
        ggnode: [DEVELOPER_ID, ENTITLEMENTS_XML],
        "sharp.node": [DEVELOPER_ID],
      }),
    );
    expect(result).toEqual({ checked: 3, failures: [] });
  });

  it("reports every failure, not just the first", () => {
    const appPath = app({
      "Contents/MacOS/gg-app": machO,
      "Contents/Resources/sidecar/a.node": machO,
      "Contents/Resources/sidecar/b.node": machO,
      "Contents/Resources/sidecar/c.node": machO,
      "Contents/Resources/sidecar/d.node": machO,
    });
    const result = verifyNested(
      appPath,
      "35MTH2SNXQ",
      codesignFrom({
        "gg-app": [DEVELOPER_ID, ""],
        "a.node": [NO_TIMESTAMP],
        "b.node": [NO_RUNTIME],
        "c.node": [ADHOC],
      }),
    );
    expect(result.checked).toBe(5);
    expect(result.failures).toEqual([
      "Contents/MacOS/ggnode: missing",
      `Contents/MacOS/gg-app: missing entitlements ${NODE_ENTITLEMENTS.join(", ")}`,
      "Contents/Resources/sidecar/a.node: no secure timestamp",
      "Contents/Resources/sidecar/b.node: no hardened runtime",
      "Contents/Resources/sidecar/c.node: ad-hoc signature; no hardened runtime; no secure timestamp; team not set, not 35MTH2SNXQ",
      "Contents/Resources/sidecar/d.node: not signed",
    ]);
  });

  it("rejects another team's signature", () => {
    const appPath = app({ "Contents/MacOS/gg-app": machO, "Contents/MacOS/ggnode": machO });
    const other = DEVELOPER_ID.replaceAll("35MTH2SNXQ", "396M7LY29W");
    const result = verifyNested(
      appPath,
      "35MTH2SNXQ",
      codesignFrom({
        "gg-app": [other, ENTITLEMENTS_XML],
        ggnode: [DEVELOPER_ID, ENTITLEMENTS_XML],
      }),
    );
    expect(result.failures).toEqual(["Contents/MacOS/gg-app: team 396M7LY29W, not 35MTH2SNXQ"]);
  });
});
