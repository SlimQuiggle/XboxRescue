# Xbox Rescue 1.6.0

Check which gamertags are active and what’s open on a shared Xbox before connecting or restarting. Use Microsoft's Xbox app separately for Remote Play.

[Published releases for Windows x64](https://github.com/SlimQuiggle/XboxRescue/releases) · [FleX3Designs](https://flex3designs.com/software/xbox-rescue)

## Setup

1. Extract the entire Windows ZIP to a new folder. When you're done playing, close the previous version of Xbox Rescue before opening **Xbox Rescue.exe** in the new folder. The app is unsigned. Keep the extracted files together.
2. If prompted, choose **Sign in with Microsoft**. Open Microsoft's page from the app, enter the code generated on your PC, and use the Xbox profile saved on your console. Enter credentials only on Microsoft's site.
3. If several consoles appear, choose the correct one. Use **Check now** for a fresh reading. This never starts a stream or sends a power command.

## Is someone playing?

Use **Check now** to read the console’s foreground title and the current Xbox activity your friends share with you. Rescue looks for active Xbox gamertags automatically, even if your own account is offline. When Xbox supplies it, you can also see a status such as being in a lobby or match.

Rescue checks your signed-in profile and every saved player for the selected Xbox in parallel. Choose **+ Add player** or **Manage players**. Pick a friend or enter a complete Xbox gamertag including any numbers and # suffix. Check the name that comes back. You can add multiple players and remove them individually. Only your own sign-in is needed.

The console service can leave its title and login fields empty. It doesn’t give Rescue a roster of signed-in accounts. The large **This Xbox** or **Player activity** heading tells you where the report came from. Rescue shows an active profile’s game even when the console leaves the game field blank.

- **Game open** identifies the foreground game on the selected console when Xbox supplies a matching installed title. The game can be paused or unattended.
- **Same title on Xbox** highlights friends who report the same title as this console. It compares title IDs, or exact names when an ID is missing. Even a match does not prove that player is using this console. Expand **Friends active on Xbox** to see other visible gamertags. These may be on different consoles.
- **Game active on Xbox** or **Active on Xbox** shows the chosen profile's current Xbox title, even if the console reports the dashboard or no foreground app. A profile alone cannot identify the physical console or who is holding the controller. If you share a sign-in, the app cannot distinguish the people using it.
- **Appears offline**, **Couldn’t verify activity** and missing titles never prove the Xbox is free. Privacy settings, appearing offline, a service delay or an unreported game can hide activity. Check with the player if you are unsure.

The app checks every 30 seconds while visible and refreshes when you return after 15 seconds. Check the timestamp before connecting. If a reading is over a minute old, Rescue hides the activity until it can check again. Rescue cannot intercept a connection made in the Xbox app.

## Connection details

**Watch for 1 hour** checks reported status every 30 seconds even while minimized. After two matching readings of new app or media activity, or two On readings after a power transition, it flashes the taskbar and requests a Windows notification. An alert does not confirm that Remote Play works. If command delivery recovers without a visible status change, there may be no alert. Keep the PC awake and Rescue open. Choose **Stop watch** to cancel. Watching never sends a command or starts a stream.

Use **Connection details** for a read-only snapshot from Xbox management and Remote Play. Recheck refreshes both services. This never starts a stream or sends a console command. Power can be stale even if both services agree. Session counts are for your account across home consoles. An empty response doesn't tell you whether someone else is playing.

If Remote Play and power commands both fail with WNS errors, Xbox may be unable to contact the console. Check [Xbox status](https://support.xbox.com/en-US/xbox-live-status) and try [Remote Play](https://www.xbox.com/remoteplay) again later. A local restart may be necessary.

## Restart

**Review restart** checks activity and always asks for confirmation with **Cancel** selected. **Restart anyway** rechecks before sending the command. If the activity changes or the console no longer reports On, Rescue stops. A sleeping console shows **Review wake & restart**. You can approve the wake, review fresh activity and still cancel the restart.

Restarting interrupts everyone using the Xbox and may lose unsaved progress. The app never restarts on launch or starts Remote Play.

Leave the window open until **Restart verified** appears. This means the Xbox reported going offline or restarting and then reported online twice. You can now try the native Xbox app. An accepted command alone does not verify a restart. If a command times out, refresh before retrying. The first request may still take effect.

**ErrorCallingWNS** means Xbox reported a problem delivering a command. The console can still appear online. After a restart delivery error, Rescue checks power for 45 seconds and keeps watching if shutdown starts. It never resends the command automatically. If the error persists and Remote Play cannot connect, have someone at the console hold the controller’s Xbox button and select **Restart console → Restart**.

## Requirements and privacy

Enable Remote features in Xbox Settings → Devices & connections. For standby wake, check Sleep mode and active hours. The console must be linked to your account and reachable by Xbox remote management. A fully powered-off, disconnected or frozen console may need local help. Reported power and activity can lag. This unofficial utility depends on Xbox services that can change.

The app reuses its encrypted sign-in under the same Windows account. Saved players’ Xbox IDs and gamertags are encrypted in `player.bin` and grouped by console. An optional local `player-hint.txt` can suggest a unique friend with a matching prefix and numeric suffix. Suggestions are marked until you save the player. Sign out to remove your session and player settings. Friends’ activity is read from Xbox and kept in memory. Only current Xbox activity and gamertags are displayed. You do not get a list of all users signed in to a console. The app keeps up to 60 recent status events locally under `%APPDATA%\Xbox Rescue`. Do not share your profile files or sign-in code. Nothing in this tool controls or closes the native Xbox app.

## Build and test

To identify games, Rescue can look up the selected console’s installed apps through Xbox. It keeps matched title information in memory for up to five minutes. Only a foreground match identifies a title on this console. The separate [Xbox presence check](https://docs.xbox.com/reference/live/rest/uri/presence/uri-usersmeget) excludes historical titles and other device types. No title or gamer identity is written to the activity log.

On Windows x64 with Node.js 24, run `npm.cmd ci`, `npm.cmd run check`, `npm.cmd test`, then `npm.cmd run pack`. Find the portable app and ZIPs under `release-1.6.0`. The project uses Electron, React and xal-node. See THIRD-PARTY.txt for licensing.

For the isolated window test, run `node build.mjs --smoke` followed by `node_modules\electron\dist\electron.exe smoke-dist\main.cjs --disable-gpu`. This hidden test build uses fake console responses and its own data folder. Results appear in smoke.log.

