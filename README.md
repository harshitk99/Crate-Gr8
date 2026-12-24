# Crate

Drop in a folder of beats. Crate files every one by month, artist and genre, then lets you send any selection as one link that plays in the browser.

## Run it

Needs Node 22.13 or newer. ffmpeg is installed with the packages.

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

Open http://localhost:4000 and create an account. No beats to hand? `npm run demo` writes 100 synthetic ones to `demo-beats/`.

## Put it online so your links work for other people

A shared link only opens for others when Crate runs somewhere they can reach.

**Quick, from your own computer.** Leave Crate running and, in a second terminal, run:

```bash
npx cloudflared tunnel --url http://localhost:4000
```

It prints a public https address. Open Crate at that address and links you create will use it. They work while your computer and the tunnel are on, and the address changes each time.

**Permanent.** Deploy the included `Dockerfile` to any host that runs containers and offers a persistent disk (Railway, Render, Fly.io, a VPS).

1. Mount a disk at `/data`. Your beats and database live there, and without it they are lost on every deploy.
2. Size it for your library: originals are kept, plus a 160 kbps preview of each.
3. After making your own account, set `ALLOW_SIGNUP=false` so nobody else can register.

| Setting | Default | What it does |
|---|---|---|
| `PORT` | 4000 | Port to listen on |
| `DATA_DIR` | `./data` | Where beats and the database live. Back this up |
| `ALLOW_SIGNUP` | on | `false` stops new accounts once one exists |
| `PUBLIC_URL` | the address you're visiting | Address used in shared links |
| `MAX_FILE_MB` | 500 | Largest single file |
| `WORKERS` | up to 4 | Beats analysed at once |
| `TRUST_PROXY` | loopback (1 in Docker) | Number of proxies in front of Crate |

Forgot your password? There is no email reset. On the server: `npm run reset-password -- you@example.com "new password"`.

## How sorting works

For each beat, the first of these that gives an answer wins:

1. You set it by hand. This is never overwritten.
2. The file name: `[FREE] Weeknd Type Beat - Midnight 110bpm Cm.wav`. Any "X type beat" works, even for artists Crate has never heard of.
3. The nearest folder that names an artist or genre.
4. Tags inside the file.
5. The sound. Crate measures tempo, key, low end, brightness, hi-hat rate and drum punch, and picks the closest of the artists or genres you chose under **Sorting**.

Sound matching starts from built-in profiles for about 60 artists and 18 genres. Every beat you name or correct pulls those profiles toward your own style. When Crate isn't sure it adds a `?` and lists the beat under **To check**. Click any artist name to see why it was chosen.

Month and year come from a date in the file name, then the folder (`2024/March`), then the file's tags, then its last-modified date. Copying files between drives can change that last one, so dated folders are the most reliable.

## Code

- `server/` Express API, SQLite, audio analysis (`analyze.js`), sorting rules (`classify.js`), artist and genre profiles (`catalog.js`)
- `web/` React interface
- `npm test` runs everything, including a 100-beat end-to-end test. `npm run dev` for development.
