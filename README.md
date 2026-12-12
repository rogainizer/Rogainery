# Rogainery prototype

A browser-based rogaining prototype with solo and multiplayer events. Generate a course, plot a route on the map, navigate in 3D, punch controls in any order, and return to the start/finish.

## Run locally

Install Node.js 20.19+ or 22.12+, then build and start the server:

```powershell
npm install
npm run build
npm start
```

Open `http://127.0.0.1:8787` in a WebGL-capable desktop browser. The server provides shared map storage for both solo and multiplayer. Run `npm test` for the tests. `npm run dev` starts Vite for client development, but server map storage and multiplayer require the Rogainery server.

## Host or join a multiplayer event

On the host PC, build the game and start the multiplayer server:

```powershell
npm install
npm run build
npm start
```

After changing the game, rebuild and restart the server, then refresh every player's browser so everyone uses the same course generator.

Open `http://127.0.0.1:8787` on the host. By default the server listens **only on that PC**; multiple browser windows there can be used to try it out. To allow other computers to connect, stop the server with Ctrl+C and explicitly listen on the network:

```powershell
npm start -- --host 0.0.0.0 --port 8787
```

The host can use `ipconfig` to find its local IPv4 address. Other players on that network open the host's address and port in their browsers, for example `http://192.168.1.10:8787`. Players outside the local network also need the host's reachable public address and appropriate router forwarding. Configure any Windows firewall or router rules yourself, restricted to trusted player IP addresses; the game does not change them. Binding to `0.0.0.0` listens on all network interfaces. Stop the server with Ctrl+C when finished.

To find a remote player's public IPv4 address for a firewall rule, ask them to run this in PowerShell and send you the result:

```powershell
curl.exe -4 https://api.ipify.org
```

The address may change if their connection or VPN reconnects, or they switch networks.

For the `192.168.86.*` local network, the optional script below allows inbound TCP port 8787 from `192.168.86.0/24` on Windows **Private** network profiles only. In a normal PowerShell window, from the project directory:

```powershell
.\scripts\allow-lan-firewall.ps1
```

Windows will request administrator approval (and may require administrator credentials) before adding the rule. Add `-WhatIf` to preview without elevation or a change. The script does not replace an existing rule with the same name. To remove the rule later, run `Remove-NetFirewallRule -Name 'Rogainery-Multiplayer-8787-LAN'` as Administrator. This rule does not allow players connecting from public internet addresses; your network must be marked Private for the rule to apply.

Choose **Multi User**. The host chooses a server or file map, enters a name and selects **Create event**. Others open the same server, choose **Multi User**, enter distinct names and select **Join event**. Everyone receives the same course and can draw a private plan. At least two and up to 16 players can participate in the server's one event.

Create or edit maps and speed settings using **Create Map** before creating an event.

Select **I'm ready** when finished planning. Once everyone is ready, a visible ten-second countdown starts and all clocks use the same server start time; no start punch is needed. Players cannot move until the server starts the event after the countdown. A player can select **Not ready** during the countdown to cancel it. Joining is closed during the countdown and event. Readying also requests full screen; if the browser refuses, use the on-screen full-screen button once the event starts.

Other players appear as people in the 3D terrain and can be hidden by terrain or vegetation. They are not shown on your map. Each player punches controls independently and finishes by pressing E at the finish. After finishing, wait for every other player to finish or disconnect. Results show each player's score or DNF and their actual route in a distinct colour, **not** anyone's planned route. Actual routes are sampled from reported positions and may be simplified on long events.

Leaving or losing the connection during an event marks that player DNF; reconnection is not supported. An abruptly lost network connection may take roughly 30–60 seconds to detect. If the host leaves the lobby, it closes; after the event starts, the host can be DNF while the other players continue, provided the server is still running. Stopping the server or refreshing a playing browser loses that connection and its unsaved session.

### Network safety

This is a trusted-player prototype, not a secure public service. It has no accounts, passwords or encryption. Anyone who can access the server can read and replace its saved maps. The server checks positions, control proximity and timing, but movement is reported by clients and can be manipulated. All players' current positions are sent to the other clients, even when their avatars are hidden; they are not secret from someone inspecting network traffic. Do not expose the server to untrusted networks or the public internet without additional security and network protection.

## Play

Choose **Create Map**, then **Options** to set map size, event duration, hills, forest density and number of controls. Changes apply immediately; changing terrain settings generates a new course, and **New terrain** generates another. Choose **Single User** and select a map, then click the map to plan a route. Use **Clear route** to start over, or **Go to start** when ready. Press E near the triangular **START** control to start the clock. In multiplayer, the event starts automatically after everyone is ready. The control changes to **FINISH**; return and press E to finish. The start/finish control turns green when you are close enough to punch it.

In **Create Map**, use the toolbar above the map to select an editing tool. Its options appear in a floating panel; drag its title bar to move it, or focus the title bar and use the arrow keys. Select the active tool again or close the panel to stop editing, or choose another tool to switch. An unfinished new track requires confirmation before it is discarded.

Press **Ctrl+Z** to undo up to 50 map changes, including course options. While drawing a new track, Ctrl+Z removes the last point first. Close the speed settings or save/load dialog to undo map changes; text fields keep their normal undo behavior. Loading another map or leaving the editor clears the undo history.

Select **Tracks** to change terrain paths. Select a track on the map, then click one of its points and click its new position; use **Insert point** to add a bend or **Remove track** to delete it. Select **Add track**, click at least two points, and choose **Finish track** to add a path. Cancel an unfinished change with **Cancel**. Tracks must stay within the map and clear of cliffs. Replaying the same map keeps its edited tracks.

Select **Controls** to add, move, renumber or remove controls, or move the shared start/finish together. Select a control on the map before changing it; follow the on-screen prompts for each action. Numbers must be unique whole numbers from 20 to 110. Controls and the start/finish must be at least 24 m apart, at least 12 m inside the map, and clear of cliffs. Replaying the same map keeps the edited controls and start/finish. The generated-controls setting applies when generating a new course; the displayed total reflects subsequent edits.

Select **Forest**, then click a forest to show its boundary points. Click a point and then its new location to reshape the boundary; **Cancel** abandons an unfinished move. Boundaries cannot cross themselves. Trees and forest movement effects update to match; tracks, lakes and the start still remain clear of trees.

Select **Lakes** to reshape, add or remove lakes. Select a lake and click a boundary point followed by its new position. To add one, select **Add lake**, then click its centre and edge; use **Cancel** to abandon an unfinished edit. Lakes must remain on relatively flat ground, inside the map and clear of cliffs and other lakes; each boundary must surround its centre and cannot cross itself. A map can have up to eight lakes. Terrain, trees and wading update when a lake changes.

Select **Contours**, click a contour to show its points, then click a point and its new position. This reshapes the nearby 3D terrain; other contour elevations remain in place and the move cannot cross another contour. Feedback in the floating panel explains whether a move succeeded or why it could not be made. Use **Cancel move** to abandon a point move. Moves are limited to 1–30 m at a time and must stay clear of lakes, cliffs and map edges. Up to 64 contour moves can be stored on a map.

Select **Options**, then **Configure speed adjustments** in **Create Map** to change walking and running speeds, speed multipliers, terrain factors, uphill effects and map, compass and watch reductions. Terrain percentages are relative to open ground, except swimming, which is relative to wading. Uphill reduction is per 100% grade, subject to the minimum uphill speed. Aid reductions add together and cannot exceed 100%. **Restore defaults** fills in the original values; select **Apply settings** to use them. Settings are saved with the map; all players use its fastest speed multiplier.

Set **Position map penalty** in **Options** to the whole number of minutes deducted whenever a player opens the position map after the event starts. The default is 2 minutes; set it to 0 for no penalty. This setting is saved with the map and applies separately to each player. Opening the map before the solo start punch is free.

Use **Load Map** to load a server map or JSON file. Use **Save Map**, enter a name and select **Save on server** to share the map, or **Download map** to save a JSON file. Server maps persist in `.rogainery/maps` relative to the server's working directory; back up this directory separately. Saving with an existing name asks before replacing it. Maps include the terrain and speed settings, duration, edited contours, lakes, forest areas, tracks, controls and start/finish, but not planned routes or results. Older maps without speed settings use the defaults.

Previously saved browser maps are not deleted, but they are no longer accessible from the current interface. Export them using an earlier version of the game if needed. Maps use the course generator to rebuild terrain; if a future version generates different terrain, incompatible saved maps are rejected rather than silently changed.

The event opens in full screen when supported; otherwise it fills the browser window, with a button to retry full screen. Click the terrain to capture the mouse; move with WASD or the arrow keys, or hold the left mouse button on the terrain to move forward. Look with the mouse, hold Shift to run with either movement method, and press E near a control to punch it or near the start to finish. Escape opens the key guide and releases the mouse; the browser may also exit full screen. The guide offers **Quit game**, with a confirmation before returning to the main menu. Quitting an active multiplayer event marks you DNF; if you have already finished and are waiting for results, your finished result remains available to the other players. If mouse capture is unavailable, hold the left mouse button and drag on the terrain to look around while moving.

Press **M** for the regular map, or **Shift+M** to open a map showing your current position and actual route. Either shortcut closes the map when it is open. Each opening of the position map during an event also deducts the configured time penalty from your remaining time; this can lead to late penalties. By default, the regular map reduces movement speed by 25%; the position map reduces it by 50%. Press **C** for the compass and **T** for the time; each reduces speed by another 10% while shown. Reductions add together. The clock continues while using aids or reading the field guide. Your score is shown after finishing, not during the event. Each control has a unique number from 20 to 110, shown on its flag and the map. Its points are its number rounded down to the nearest 10: for example, control 82 is worth 80 points. The flag turns green when you are close enough to punch it and stays visible afterwards. Smooth, solid contour lines are spaced at 10 m of elevation, with the 50 m lines thicker; forest is shaded green. Black ticked lines mark impassable cliffs; go around their ends. Cliffs follow steep slopes (at least a 20% grade across their length), so gentler courses can have fewer or no cliffs. The terrain rises and falls to meet each cliff's top and base.

Running drains stamina; walking or resting restores it. Forest and uphill travel normally reduce speed, and tree trunks must be walked around. Blue areas on the map are lakes in flat terrain. By default, within 5 m of the shore you wade at half your normal walking or running speed; farther out you swim at 75% of wading speed (37.5% of normal). The generator tries lakes with three times their previous surface area, then smaller lakes if those do not fit. When possible, one control is placed on land at a lake's edge. Some courses may still have fewer or no lakes where suitable flat, clear ground is unavailable. Forest boundaries are also smoothly drawn on the map. Brown dashed lines on the map mark tracks, which are also visible in the terrain. By default, walking and running on a track are 35% faster than in open ground, and forest no longer slows you there; uphill effects and stamina still apply. This prototype deducts 10 points for each minute or part minute late, to a minimum final score of zero. You must return to the start and press E to finish, including when late.

In solo play, your actual route is recorded from the start punch to the finish punch. After finishing, it appears as a solid blue line on the map. Use **Hide actual route** or **Show actual route** to toggle it. **Replay same map** returns to route planning in solo play, or prepares the map for a new multiplayer event. Planned and actual routes are cleared. Routes are kept only until you start a new course or refresh the page.

## Prototype limitations

Terrain and vegetation are procedural rather than photorealistic; forests have irregular boundaries and mix conifers and broadleaf trees with varied shapes and colours. The map is a simplified representation, not a standards-compliant orienteering map. Events and results are not persistent; there is no touch control, sound or accounts. The game runs in real time, including while its browser tab is in the background.
