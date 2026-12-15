# Xbox Rescue 1.1

A one-click restart utility for a shared Xbox. Use Microsoft's Xbox app separately for Remote Play.

[Download Xbox Rescue for Windows x64](https://github.com/SlimQuiggle/XboxRescue/releases/download/v1.1.0/XboxRescue-v1.1.0-win-x64.zip) · [Release notes](https://github.com/SlimQuiggle/XboxRescue/releases/latest) · [FleX3Designs](https://flex3designs.com/software/xbox-rescue)

## Setup

1. Extract the entire Windows ZIP to a new folder. When you're done playing, close the previous version of Xbox Rescue before opening **Xbox Rescue.exe** in the new folder. The app is unsigned. Keep the extracted files together.
2. If prompted, choose **Sign in with Microsoft**. Open Microsoft's page from the app, enter the code generated on your PC, and use the Xbox profile saved on your console. Enter credentials only on Microsoft's site.
3. If several consoles appear, choose the correct one. Check the name before clicking. The refresh icon reads status without issuing a power command.

## Restart

**Restart Xbox** sends a restart immediately after checking the console. This interrupts everyone using it and may lose unsaved progress. There is no confirmation dialog. A sleeping console shows **Wake & restart**, which first requests a wake and waits for the console to come online. The app never restarts on launch or starts Remote Play.

Leave the window open until **Restart verified** appears. This means the Xbox reported going offline or restarting and then reported online twice. You can now try the native Xbox app. An accepted command alone does not verify a restart. If a command times out, refresh before retrying. The first request may still take effect.

## Requirements and privacy

Enable Remote features in Xbox Settings → Devices & connections. For standby wake, check Sleep mode and active hours. The console must be linked to your account and reachable by Xbox remote management. A fully powered-off, disconnected or frozen console may need local help. Reported power and activity can lag. This unofficial utility depends on Xbox services that can change.

The app reuses its encrypted sign-in under the same Windows account. Sign out to remove the saved session. The app keeps up to 60 recent status events locally under `%APPDATA%\Xbox Rescue`. Do not share your profile file or sign-in code. Nothing in this tool controls or closes the native Xbox app.

## Build and test

On Windows x64 with Node.js 24, run `npm.cmd ci`, `npm.cmd run check`, `npm.cmd test`, then `npm.cmd run pack`. Find the portable app and ZIPs under `release-1.1`. The project uses Electron, React and xal-node. See THIRD-PARTY.txt for licensing.

For the isolated window test, run `node build.mjs --smoke` followed by `node_modules\electron\dist\electron.exe smoke-dist\main.cjs`. This hidden test build uses fake console responses and its own data folder. Results appear in smoke.log.

