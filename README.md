# her eyes

A minimal, monochrome-to-crimson, audio-reactive interactive ASCII web experience built around `song.m4a` and `her.mp4`.

## Running Locally

Serve the directory over HTTP (required so `<canvas>` pixel sampling on `her.mp4` and Web Audio playback do not hit `file://` CORS restrictions).

Using Node (zero dependencies, includes HTTP byte-range support):

```bash
npm run dev
```

Or with `npx serve`:

```bash
npx serve .
```

Then open `http://127.0.0.1:4173` (or `http://localhost:3000`) and click `[ tap to begin ]`. Move the cursor near the bottom-right corner to reveal `mute / replay`.
