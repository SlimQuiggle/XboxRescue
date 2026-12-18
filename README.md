# Xbox Rescue 1.4

A one-click restart utility for a shared Xbox. Use Microsoft's Xbox app separately for Remote Play.

[Published releases for Windows x64](https://github.com/SlimQuiggle/XboxRescue/releases) · [FleX3Designs](https://flex3designs.com/software/xbox-rescue)

## Setup

1. Extract the entire Windows ZIP to a new folder. When you're done playing, close the previous version of Xbox Rescue before opening **Xbox Rescue.exe** in the new folder. The app is unsigned. Keep the extracted files together.
2. If prompted, choose **Sign in with Microsoft**. Open Microsoft's page from the app, enter the code generated on your PC, and use the Xbox profile saved on your console. Enter credentials only on Microsoft's site.
3. If several consoles appear, choose the correct one. Check the name before clicking. The refresh icon reads status without issuing a power command.

## Connection details

**Watch for 1 hour** checks reported status every 30 seconds even while minimized. After two matching readings of new app or media activity, or two On readings after a power transition, it flashes the taskbar and requests a Windows notification. An alert does not confirm that Remote Play works. If command delivery recovers without a visible status change, there may be no alert. Keep the PC awake and Rescue open. Choose **Stop watch** to cancel. Watching never sends a command or starts a stream.

Use **Connection details** for a read-only snapshot from Xbox management and Remote Play. Recheck refreshes both services. This never starts a stream or sends a console command. Power can be stale even if both services agree. Session counts are for your account across home consoles. An empty response doesn't tell you whether someone else is playing.

If Remote Play and power commands both fail with WNS errors, Xbox may be unable to contact the console. Check [Xbox status](https://support.xbox.com/en-US/xbox-live-status) and try [Remote Play](https://www.xbox.com/remoteplay) again later. A local restart may be necessary.

## Restart

The app checks status every 30 seconds while the window is visible and again before restarting. A game or app in the foreground or playing media triggers **Review restart** with Cancel selected by default. An open game can be paused or unattended. **Player activity unknown** means Xbox provided no usable activity signal. The dashboard can also be in use. Check with anyone who might be playing.

**Restart Xbox** sends a restart immediately after checking the console if no game, app or media activity is detected. Restarting interrupts everyone using it and may lose unsaved progress. A sleeping console shows **Wake & restart**, which first requests a wake and waits for the console to come online. The app never restarts on launch or starts Remote Play.

Leave the window open until **Restart verified** appears. This means the Xbox reported going offline or restarting and then reported online twice. You can now try the native Xbox app. An accepted command alone does not verify a restart. If a command times out, refresh before retrying. The first request may still take effect.

**ErrorCallingWNS** means Xbox reported a problem delivering a command. The console can still appear online. After a restart delivery error, Rescue checks power for 45 seconds and keeps watching if shutdown starts. It never resends the command automatically. If the error persists and Remote Play cannot connect, have someone at the console hold the controller’s Xbox button and select **Restart console → Restart**.

## Requirements and privacy

Enable Remote features in Xbox Settings → Devices & connections. For standby wake, check Sleep mode and active hours. The console must be linked to your account and reachable by Xbox remote management. A fully powered-off, disconnected or frozen console may need local help. Reported power and activity can lag. This unofficial utility depends on Xbox services that can change.

The app reuses its encrypted sign-in under the same Windows account. Sign out to remove the saved session. The app keeps up to 60 recent status events locally under `%APPDATA%\Xbox Rescue`. Do not share your profile file or sign-in code. Nothing in this tool controls or closes the native Xbox app.

## Build and test

To identify the foreground title, Rescue can look up the selected console’s installed apps through Xbox. It keeps only the matching title in memory. No title or gamer identity is written to the activity log.

On Windows x64 with Node.js 24, run `npm.cmd ci`, `npm.cmd run check`, `npm.cmd test`, then `npm.cmd run pack`. Find the portable app and ZIPs under `release-1.4`. The project uses Electron, React and xal-node. See THIRD-PARTY.txt for licensing.

For the isolated window test, run `node build.mjs --smoke` followed by `node_modules\electron\dist\electron.exe smoke-dist\main.cjs --disable-gpu`. This hidden test build uses fake console responses and its own data folder. Results appear in smoke.log.

