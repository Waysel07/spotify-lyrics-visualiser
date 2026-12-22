# Spotify Lyrics Visualiser

Full-screen, synced lyrics for whatever Spotify is playing, in your browser. No build step, no server of its own.

![Demo mode: Kinetic Black, then Editorial Grain](docs/demo.webp)

| Editorial Grain | Album Glass | Kinetic Black |
| --- | --- | --- |
| ![Editorial Grain](docs/editorial.webp) | ![Album Glass](docs/glass.webp) | ![Kinetic Black](docs/kinetic.webp) |

## Features

- Three styles: **Editorial Grain** (serif, film grain, one line at a time), **Album Glass** (scrolling column in the cover's colours) and **Kinetic Black** (big type on black, with cover and title bottom-left).
- Colours taken from the album art.
- Follows playback from any device on your Spotify account: play, pause, skip and seek.
- Demo mode with a built-in song, so you can try it without an account.
- Search any song on LRCLIB and play its lyrics without Spotify.
- Fullscreen, a timing offset, and reduced motion if your system asks for it.

## Quick start

You need Python 3, or any other static file server. Opening `index.html` as a file does not work.

```sh
git clone https://github.com/Waysel07/spotify-lyrics-visualiser.git
cd spotify-lyrics-visualiser
cp config.example.js config.js
python3 -m http.server 8000 --bind 127.0.0.1
```

Open <http://127.0.0.1:8000/>. Without a Spotify login it starts in demo mode; **D** turns the demo off and on.

The `cp` line creates your local settings file. The app also runs without it, but the browser console then shows a 404 for `config.js`.

## Spotify setup

The full walkthrough, with troubleshooting, is in [SETUP.md](SETUP.md). Short version:

1. Create an app at [developer.spotify.com](https://developer.spotify.com/dashboard).
2. Add `http://127.0.0.1:8000/` as a redirect URI, exactly like that. Spotify does not accept `localhost`.
3. Put the app's Client ID in `config.js`, or leave that empty and paste the ID into Settings. No client secret is needed.
4. Press **S**, then **connect spotify**.

New Spotify apps run in development mode: the app owner needs Premium, and everyone else who wants to log in has to be added under **User Management** in the app's dashboard.

If you host it somewhere else, serve it over HTTPS and add that address as a redirect URI too.

## Keys

| Key | Action |
| --- | --- |
| `1` `2` `3` | Editorial Grain, Album Glass, Kinetic Black |
| `F` | Fullscreen |
| `S` | Settings |
| `D` | Demo on or off |
| `/` | Search LRCLIB |
| `-` `+` | Timing offset |
| `Space` | Pause or play (demo and search) |
| `←` `→` | Skip 5 seconds (demo and search) |
| `Esc` | Close a panel |

## Lyrics and timing

Lyrics come from [LRCLIB](https://lrclib.net), which times whole lines. The timing of single words inside a line is estimated from their length, vowels and punctuation (`js/words.js`), so it will not always match the singer. If everything runs early or late, use the offset. Songs with untimed lyrics scroll slowly, and some songs have none at all.

## Privacy

Everything runs in your browser. Apart from whatever serves these files, the app only talks to:

- **Spotify**, to log you in, read what is playing and load the cover.
- **LRCLIB**, which receives the title, artist, album and length of a song, or your search text.

Spotify tokens, your settings, a typed Client ID and a small lyrics cache are kept in the browser's `localStorage`. **disconnect** in Settings removes the tokens. There is no analytics.

## Tests

```sh
npm test
```

Needs Node.js; there are no dependencies to install.

## Credits

- Lyrics: [LRCLIB](https://lrclib.net). The words belong to their respective rights holders.
- Fonts: [Instrument Serif](https://github.com/Instrument/instrument-serif) and [TikTok Sans](https://github.com/tiktok/TikTokSans), both under the SIL Open Font License (see `fonts/`).
- The demo song was written for this project.

This project is not affiliated with or endorsed by Spotify.

## License

[MIT](LICENSE). The fonts keep their own license.
