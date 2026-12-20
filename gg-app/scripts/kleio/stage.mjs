import { join } from "node:path";
import { cache, check, json, owned } from "./common.mjs";

export function stageRoot(fallback, env = process.env) {
  if (!env.KLEIO_LOCAL_STAGE) return fallback;
  const dir = join(cache, "install-app", "payload");
  check(
    env.KLEIO_LOCAL_STAGE === dir && /^[a-f0-9]{64}$/.test(env.KLEIO_LOCAL_BUILD),
    "Unexpected local staging destination.",
  );
  owned(dir);
  check(
    json(join(dir, "owner.json")).fingerprint === env.KLEIO_LOCAL_BUILD,
    "Invalid local build owner.",
  );
  return dir;
}
