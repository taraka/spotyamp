# Spotyamp

A classic-style desktop player for Spotify playlists, for Windows and macOS.

![Spotyamp's visualiser, player, playlist and media library](docs/screenshot.png)

It plays music itself where it can, which takes [some setup](#built-in-player).
Otherwise it drives the official Spotify app through Spotify Connect, starting
it if necessary.

## You need

- Spotify **Premium** (Spotify requires it for playback control)
- The [Spotify desktop app](https://www.spotify.com/download), signed in, unless
  you set up the built-in player
- [Node.js](https://nodejs.org) 22 or later, to run from source

## Run

```sh
npm install
npm run demo   # try it with fake data, no account needed
npm start
```

The first run downloads the [castlabs build of
Electron](https://github.com/castlabs/electron-releases) from GitHub.

The first start walks you through connecting your account:

1. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard) with **Web API** ticked.
2. Set its redirect URI to `http://127.0.0.1:43857/callback`.
3. Paste its Client ID into Spotyamp and sign in. There is no client secret to enter.

## Windows

- **EQ**, **PL**, **ML** and **VIS** on the main window open the equaliser,
  playlist, media library and visualiser. Drag a title bar to move a window and a
  bottom right corner to resize it.
- Windows snap to each other and to the screen edges. Dragging the main window
  takes everything docked to it along.
- **Equaliser:** ten bands, a preamp and presets. It only changes music played by
  the [built-in player](#built-in-player), not by the Spotify app.
- **Media library:** your playlists, saved albums and liked songs, plus search.
  Double-click a song to play it and the songs after it, up to 100, or an artist
  to see their songs and albums.
- **Radio:** select a song or an artist in the library and press R, or right-click
  one there or in the playlist. See [the limits](#limits-set-by-spotify).
- **Add to a playlist:** right-click a song, an album or an artist, or press A in
  the library. An artist adds up to ten of their songs.
- **Play from anywhere:** start something in the Spotify app and the playlist
  window shows it: the whole playlist or album, or else what's coming up.
- **Up next:** the top of the playlist window shows what Spotify plays next, including
  queued and shuffled songs. Press N or **Next** to hide it.
- **Queue:** select a song in the playlist or library and press Q. Queued songs
  are numbered in the playlist. Spotify offers no way to take one out again.
- **Visualiser:** right-click to choose one of 16 effects, which then stays until
  you turn **Change automatically** back on. Click for the next effect,
  double-click or F for full screen.
- **Listen** (in the visualiser's title bar, or the A key) makes the visuals react
  to the music. It listens to everything the computer plays, not just Spotify,
  and nothing is recorded. It needs Windows, or macOS 14.2 or later. macOS asks
  for the *System Audio Recording* permission; when run with `npm start` that
  applies to your terminal app, and not every terminal can ask for it, so use the
  built app if it is refused.

If you signed in with an earlier version, sign out and in again so that Spotyamp
may read your library and add to your playlists.

## Skins

Spotyamp wears classic Winamp skins (`.wsz` files). Drop one on any window, or
use **Skin** in the menu at the top left, which also lists the ones you have
added and links to the [Winamp Skin Museum](https://skins.webamp.org).

- Skins have no DEV, ML or VIS buttons. The menu has all three; the skin's own
  **V** opens the visualiser and the playlist's **LIST** button the media library.
- In the playlist, **ADD** opens a playlist, **REM** shows or hides what's up next,
  **SEL** jumps to a track and **MISC** queues the selected one. **AUTO** and the
  balance slider do nothing.
- Anything a skin leaves out keeps Spotyamp's own look. Skins' cursors and
  unusual window shapes aren't used, nor are "modern" (`.wal`) skins.

## Built-in player

Spotyamp tries this first, so the Spotify app doesn't have to be open. Spotify
doesn't officially support it in Electron, so it may not work. Spotyamp's copy of
Electron has to be signed before Spotify will serve it music:

1. Install Python 3.7 or later, then `python3 -m pip install castlabs-evs`
   (on Windows, `py -3` instead of `python3`).
2. Create a free castlabs account: `python3 -m castlabs_evs.account signup`.
3. Run `npm run vmp-sign`. Repeat this if the `castlabs` folder is deleted or
   Spotyamp moves to a newer Electron.
4. Run `npm start`. If you signed in with an earlier version, sign out and in
   again first.

If it fails, Spotyamp carries on in the Spotify app and shows the reason in the
DEV menu. Untick **Built-in player** there to always use the Spotify app, or
untick and tick it to try again.

If Spotify refuses the DRM licence even though signing worked, check the
signature with `python3 -m castlabs_evs.vmp verify-pkg castlabs`, and start
Spotyamp from a normal terminal: one inside another app can break the check. `npm start` prints more detail.

## Build installers

```sh
npm run dist:win   # dist/*.exe, on Windows
npm run dist:mac   # dist/*.dmg, on a Mac
```

These first install electron-builder into `installer/`, so that running the app
doesn't need it. The *Build* GitHub Action does both and attaches the installers to the run. They
aren't code-signed with a paid certificate, so Windows SmartScreen and macOS
Gatekeeper will warn on first launch.

For installers with a working built-in player, set `VMP_SIGN=1` when building, on
a machine that is logged in to castlabs as above.

## Keys

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| Z / X / C / V / B | Previous / play / pause / stop / next | L | Open playlist |
| Left / Right | Seek 5 seconds | J | Jump to track |
| Up / Down | Volume (or move in a list) | S / R | Shuffle / repeat |
| Enter | Play the selected track | Q | Queue the selected track |
| Ctrl+D | Toggle double size | | |

Click the clock for remaining time and the small spectrum to change its style. More
sizes, always-on-top and sign-out are in the menu at the top left.

## Limits set by Spotify

- Apps may only **list** playlists you own or collaborate on. Others still play;
  Spotyamp then shows the upcoming queue instead of the full list.
- Apps can't use Spotify's own radio. Spotyamp makes one of up to 50 songs from the
  artist's songs, their genres, the people they record with, compilations and other
  people's playlists, as far as Spotify allows. How well it fits varies.
- Apps get no access to the audio of the Spotify app, so the equaliser doesn't
  affect it, and the visuals are decorative unless you turn on *Listen*.

## Code

`src/main` holds the Electron main process: `auth.js` (PKCE sign-in),
`spotify.js` (Web API), `player.js` (playback state and commands), `deck.js` (the
open track list and queue), `windows.js` and `snap.js` (docking windows),
`radio.js` (choosing songs), `skins.js` (reading skin files), `builtin.js` and `equaliser.js` (the built-in player and its sound) and `demo.js`
(fake API, also used by the tests). `src/renderer` holds a page
for each window; `skin.js` dresses them in a skin. Run the
tests with `npm test`.

The positions of the parts of a skin come from [Webamp](https://github.com/captbaritone/webamp).

Not affiliated with Spotify or Winamp.
