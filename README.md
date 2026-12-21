# Spotyamp

A classic-style desktop player for Spotify playlists, for Windows and macOS.

![Spotyamp playing a demo playlist](docs/screenshot.png)

Spotyamp is a remote control with a retro face: it picks the playlist and drives
playback, while the official Spotify app produces the sound (through Spotify
Connect). If Spotify isn't running, Spotyamp starts it.

## You need

- Spotify **Premium** (Spotify requires it for playback control)
- The [Spotify desktop app](https://www.spotify.com/download), signed in
- [Node.js](https://nodejs.org) 22 or later, to run from source

## Run

```sh
npm install
npm run demo   # try it with fake data, no account needed
npm start
```

The first start walks you through connecting your account:

1. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard) with **Web API** ticked.
2. Set its redirect URI to `http://127.0.0.1:43857/callback`.
3. Paste its Client ID into Spotyamp and sign in. There is no client secret to enter.

## Built-in player (experimental)

Plays inside Spotyamp, so the Spotify app doesn't have to be open. Spotify
doesn't officially support this in Electron, so it may not work. It uses the
[castlabs build of Electron](https://github.com/castlabs/electron-releases),
which has to be signed before Spotify will serve it music:

1. Install Python 3.7 or later, then `python3 -m pip install castlabs-evs`
   (on Windows, `py -3` instead of `python3`).
2. Create a free castlabs account: `python3 -m castlabs_evs.account signup`.
3. Run `npm run vmp-sign`. Repeat this after reinstalling `node_modules`.
4. Run `npm start` and tick **DEV > Built-in player (experimental)**. If you
   signed in with an earlier version, sign out and in again first.

If it fails, the reason is shown in the title display and the DEV menu, and
Spotyamp goes back to using the Spotify app. `npm start` prints more detail.

## Build installers

```sh
npm run dist:win   # dist/*.exe, on Windows
npm run dist:mac   # dist/*.dmg, on a Mac
```

The *Build* GitHub Action does both and attaches the installers to the run. They
aren't code-signed with a paid certificate, so Windows SmartScreen and macOS
Gatekeeper will warn on first launch.

For installers with a working built-in player, set `VMP_SIGN=1` when building, on
a machine that is logged in to castlabs as above.

## Keys

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| Z / X / C / V / B | Previous / play / pause / stop / next | L | Open playlist |
| Left / Right | Seek 5 seconds | J | Jump to track |
| Up / Down | Volume (or move in the track list) | S / R | Shuffle / repeat |
| Enter | Play the selected track | Ctrl+D | Toggle double size |

Click the clock for remaining time and the visualiser to change its style. More
sizes, always-on-top and sign-out are in the menu at the top left.

## Limits set by Spotify

- Apps may only **list** playlists you own or collaborate on. Others still play;
  Spotyamp then shows the upcoming queue instead of the full list.
- Apps get no access to the audio, so the visualiser is decorative and there is
  no equaliser or balance control.

## Code

`src/main` holds the Electron main process: `auth.js` (PKCE sign-in),
`spotify.js` (Web API), `player.js` (playback state and commands),
`builtin.js` (the experimental built-in player) and `demo.js`
(fake API, also used by the tests). `src/renderer` holds the interface. Run the
tests with `npm test`.

Not affiliated with Spotify or Winamp.
