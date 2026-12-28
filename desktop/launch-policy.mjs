// A terminal launched by a different edition may export its profile and CLI paths.
export function prepareLaunch(env, args) {
  if (args.length) throw new Error("Start Build Point with pnpm dev and no profile or CLI arguments");
  for (const name of Object.keys(env)) {
    if (/^(ORCA|KAPIL_CODE)_/i.test(name) && name.toUpperCase() !== "ORCA_BACKGROUND_LAUNCH") {
      delete env[name];
    }
  }
  env.ORCA_DEV_INSTANCE_LABEL = "Build Point";
  env.ORCA_DEV_DOCK_TITLE = "Build Point";
}
