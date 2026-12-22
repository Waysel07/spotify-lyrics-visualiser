# Setup guide

Step by step, from nothing to your own Spotify lyrics on screen. Takes about five minutes.

## 1. Get the files

```sh
git clone https://github.com/Waysel07/spotify-lyrics-visualiser.git
cd spotify-lyrics-visualiser
```

Or download the ZIP from the green **Code** button on GitHub and unpack it.

## 2. Start a local server

The app is plain HTML and JavaScript, but browsers block parts of it when you open `index.html` straight from disk, so it needs a small web server. Python 3 is the easiest:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

On Windows the command is usually `python` or `py` instead of `python3`.

Open <http://127.0.0.1:8000/>. Use `127.0.0.1`, not `localhost`: Spotify only accepts the IP form for local apps.

You should now see the demo song. Press `1`, `2` and `3` to try the three styles. Everything below is only needed for your own Spotify.

## 3. Create a Spotify app

1. Go to the [Spotify developer dashboard](https://developer.spotify.com/dashboard) and log in.
2. Click **Create app**.
3. Fill in any name and description.
4. Under **Redirect URIs**, add exactly `http://127.0.0.1:8000/`, including the trailing slash.
5. Under **Which API/SDKs are you planning to use?**, tick **Web API**.
6. Save, then open the app's **Settings** and copy the **Client ID**. You don't need the client secret.

New apps run in development mode. That means:

- The account that owns the app needs Spotify Premium.
- Anyone else who wants to use your app must be added under **User Management** with their Spotify email.

## 4. Add your Client ID

Pick one:

- **File:** copy `config.example.js` to `config.js` and paste the ID between the quotes. `config.js` is in `.gitignore`, so it never gets committed.
- **Browser:** press `S`, paste the ID into the Client ID field. It's saved in that browser only.

## 5. Connect

1. Press `S` and click **connect spotify**.
2. Log in and accept. Spotify sends you back to the app.
3. Play something on Spotify on any device. The lyrics follow along.

If the lyrics are a bit early or late for a song, nudge them with `-` and `+`.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Blank page | You opened `index.html` as a file. Use the server from step 2. |
| `INVALID_CLIENT: Invalid redirect URI` | The redirect URI in the dashboard must match the address bar exactly, e.g. `http://127.0.0.1:8000/` with the slash. |
| Login works, then "Spotify refused access" | Your account isn't added under **User Management**, or the app owner doesn't have Premium. |
| "Nothing playing" | Start playback in a Spotify app. Private sessions and some podcasts don't report what's playing. |
| "No lyrics" | LRCLIB has nothing for that song. Press `/` to search for another version. |
| 404 for `config.js` in the console | Harmless. Create `config.js` from step 4 to make it go away. |
| Different port | Use the same port in the server command, the address bar and the redirect URI. |
