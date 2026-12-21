import { expect, it, vi } from "vitest";
import { installLocal } from "./install.mjs";
import { checkInstallation, preparePromotion } from "./macos.mjs";
import { execute, preflight, withLease, withTarget } from "./build.mjs";
import { changes, git } from "./common.mjs";
import { dependencies } from "./watch.mjs";

vi.mock("./macos.mjs", () => ({ checkInstallation: vi.fn(), preparePromotion: vi.fn() }));
vi.mock("./build.mjs", () => ({
  execute: vi.fn(),
  preflight: vi.fn(),
  withLease: vi.fn(),
  withTarget: vi.fn(),
}));
vi.mock("./watch.mjs", () => ({ dependencies: vi.fn() }));
vi.mock("./common.mjs", async (importOriginal) => ({
  ...(await importOriginal()),
  changes: vi.fn(() => ({ rows: [] })),
  git: vi.fn(() => ""),
}));

it("checks sources and prerequisites without taking a lease, building, or starting promotion", async () => {
  const ctx = { root: "/fixture", args: ["--check"], stage: vi.fn() };
  await installLocal(ctx);
  expect(preflight).toHaveBeenCalledWith(ctx.root, "install");
  expect(dependencies).toHaveBeenCalledWith(ctx.root);
  expect(changes).toHaveBeenCalledWith(ctx.root);
  expect(git).toHaveBeenCalledWith(
    ctx.root,
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  );
  expect(checkInstallation).toHaveBeenCalledTimes(1);
  checkInstallation.mockImplementationOnce(() => {
    throw Error("blocked");
  });
  await expect(installLocal(ctx)).rejects.toThrow(/blocked/);
  for (const action of [execute, withLease, withTarget, preparePromotion])
    expect(action).not.toHaveBeenCalled();
});
